#!/usr/bin/env python3
"""Back up, restore, or verify a Dear Someday archive as a trusted maintainer."""
import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OBJECT_PATH = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
SHA256 = re.compile(r"[a-f0-9]{64}")


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def db_state():
    result = run("psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-f",
                 str(ROOT / "backup-state.sql"), capture_output=True, text=True)
    state = json.loads(result.stdout)
    if not state["integrity"]:
        raise ValueError("Invalid relation, counter, or schedule in the database.")
    return state


def verify_files(root, state):
    if state.get("format") != "dear-someday-recovery" or state.get("version") != 1 or state.get("integrity") is not True:
        raise ValueError("Unsupported recovery schema.")
    files = state["files"]
    paths = {item["path"] for item in files}
    existing = {file.name for file in (root / "objects").iterdir()}
    if len(paths) != len(files) or paths != existing:
        raise ValueError("Recovery objects are missing, duplicated, or unexpected.")
    for item in files:
        name, size, checksum = item["path"], item["size"], item["sha256"]
        if not OBJECT_PATH.fullmatch(name) or not isinstance(size, int) or size <= 0 or not SHA256.fullmatch(checksum):
            raise ValueError("Invalid recovery object path, size, or checksum.")
        path = root / "objects" / name
        if not stat.S_ISREG(path.lstat().st_mode) or path.stat().st_size != size:
            raise ValueError("A recovery object has an unexpected size.")
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != checksum:
                raise ValueError("A recovery object has an invalid checksum.")
    if not (root / "database.dump").is_file():
        raise ValueError("The database backup is missing.")


def s3_copy(source, destination):
    run("aws", "s3", "cp", str(source), str(destination), "--only-show-errors", "--endpoint-url",
        os.environ["SOMEDAY_STORAGE_ENDPOINT"])


def extract(archive, root, identity):
    # Decrypted output stays in the private temporary directory.
    (root / "objects").mkdir(mode=0o700)
    process = subprocess.Popen(["age", "-d", "-i", str(identity), str(archive)], stdout=subprocess.PIPE)
    assert process.stdout is not None
    seen = set()
    try:
        with tarfile.open(fileobj=process.stdout, mode="r|") as bundle:
            for entry in bundle:
                name = entry.name
                valid = name in {"manifest.json", "database.dump"} or (
                    name.startswith("objects/") and OBJECT_PATH.fullmatch(name.removeprefix("objects/")))
                if not valid or name in seen or not entry.isfile():
                    raise ValueError("An unexpected entry was found in the recovery archive.")
                seen.add(name)
                with bundle.extractfile(entry) as source, (root / name).open("xb") as target:
                    shutil.copyfileobj(source, target)
    except BaseException:
        process.kill()
        process.wait()
        raise
    while process.stdout.read(65536):
        pass
    if process.wait():
        raise ValueError("Backup decryption failed.")
    state = json.loads((root / "manifest.json").read_text())
    verify_files(root, state)
    return state


def backup(root, archive, recipient):
    state = db_state()
    root.joinpath("objects").mkdir(mode=0o700)
    run("pg_dump", "--format=custom", "--data-only", "--no-owner", "--no-privileges",
        "--table=someday.*", "--table=auth.users", "--table=auth.identities", "--table=auth.mfa_factors",
        "--file", str(root / "database.dump"))
    for item in state["files"]:
        path = item["path"]
        if not OBJECT_PATH.fullmatch(path):
            raise ValueError("Invalid object path in database.")
        s3_copy(f"s3://capsule-files/{path}", root / "objects" / path)
    verify_files(root, state)
    if db_state() != state:
        raise ValueError("Archive changed during backup. Pause writes and retry.")
    root.joinpath("manifest.json").write_text(json.dumps(state, sort_keys=True), encoding="utf-8")
    # Open exclusively to avoid replacing an existing backup.
    with archive.open("xb") as encrypted:
        try:
            encrypt = subprocess.Popen(["age", "-e", "-r", recipient], stdin=subprocess.PIPE, stdout=encrypted)
            assert encrypt.stdin is not None
            try:
                with tarfile.open(fileobj=encrypt.stdin, mode="w|") as bundle:
                    for path in [root / "manifest.json", root / "database.dump", *sorted((root / "objects").iterdir())]:
                        bundle.add(path, arcname=str(path.relative_to(root)), recursive=False)
            finally:
                encrypt.stdin.close()
                if encrypt.wait():
                    raise ValueError("Backup encryption failed.")
        except BaseException:
            archive.unlink(missing_ok=True)
            raise
    print("Encrypted backup created.")


def restore(root, state):
    current = db_state()
    if any(current["counts"].values()):
        raise ValueError("Restore requires an empty, migrated target.")
    # Upload and verify objects before restoring rows. The target stays closed throughout.
    for item in state["files"]:
        path = item["path"]
        s3_copy(root / "objects" / path, f"s3://capsule-files/{path}")
    with tempfile.TemporaryDirectory() as verification:
        verified = Path(verification)
        (verified / "objects").mkdir(mode=0o700)
        (verified / "database.dump").touch()
        for item in state["files"]:
            path = item["path"]
            s3_copy(f"s3://capsule-files/{path}", verified / "objects" / path)
        verify_files(verified, state)
    run("pg_restore", "--data-only", "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction",
        "--dbname", os.environ.get("PGDATABASE", "postgres"), str(root / "database.dump"))
    restored = db_state()
    if "profile_avatars" not in state["counts"] and restored["counts"]["profile_avatars"] == 0:
        del restored["counts"]["profile_avatars"]
        del restored["records"]["profile_avatars"]
        del restored["records"]["profiles"]
    if restored != state:
        raise ValueError("Restored database does not match the recovery manifest.")
    print("Database, relations, counters, and object checksums verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("backup", "verify", "restore"):
        command = commands.add_parser(action)
        command.add_argument("archive", type=Path)
        command.add_argument("--recipient" if action == "backup" else "--identity",
                             type=None if action == "backup" else Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="dear-someday-recovery-") as directory:
        root = Path(directory)
        if args.action == "backup":
            backup(root, args.archive, args.recipient)
        else:
            state = extract(args.archive, root, args.identity)
            if args.action == "restore":
                restore(root, state)
            else:
                print(f"Verified {len(state['files'])} original objects.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Recovery stopped: {error}") from None
