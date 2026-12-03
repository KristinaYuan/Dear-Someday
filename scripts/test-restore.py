"""Exercise the application dump against a separate, migrated PostgreSQL database."""
import os
import shutil
import sys
from pathlib import Path

import recovery


def main():
    directory = Path(sys.argv[1])
    root = directory / "restore-test"
    root.mkdir()
    objects = root / "objects"
    objects.mkdir()
    store = directory / "object-store"
    store.mkdir()
    state = recovery.db_state()
    recovery.run("pg_dump", "--format=custom", "--data-only", "--no-owner", "--no-privileges",
                 "--table=someday.*", "--table=auth.users", "--table=auth.identities", "--table=auth.mfa_factors",
                 "--file", str(root / "database.dump"))
    assert len(state["files"]) == 1
    assert state["counts"]["profile_avatars"] == 1
    entry = objects / state["files"][0]["path"]
    try:
        recovery.verify_files(root, state)
    except ValueError as error:
        assert "missing" in str(error)
    else:
        raise AssertionError("A missing original was accepted.")
    entry.write_bytes(b"bad")
    try:
        recovery.verify_files(root, state)
    except ValueError as error:
        assert "checksum" in str(error)
    else:
        raise AssertionError("A corrupted original was accepted.")
    entry.write_bytes(b"abc")
    recovery.verify_files(root, state)

    def test_transport(source, target):
        prefix = "s3://capsule-files/"
        def path(value):
            if isinstance(value, str) and value.startswith(prefix):
                return store / value.removeprefix(prefix)
            return Path(value)
        shutil.copyfile(path(source), path(target))

    recovery.s3_copy = test_transport
    os.environ["PGDATABASE"] = "someday_restore"
    recovery.restore(root, state)
    print("Independent database restore and file integrity checks passed.")


if __name__ == "__main__":
    main()
