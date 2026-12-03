# Dear Someday 部署指南

第一次配置，请先完成第 1 到 3 节。做完后，你会用自己创建的账号，在 Mac 上登录一个连接**真实云端数据库**的 Dear Someday。可以在这里暂停，确认一切正常后再上线网站和配置邮件。

| 阶段 | 去哪里操作 | 完成标志 |
| --- | --- | --- |
| 1 到 3 节 | Supabase 网页和 Mac 终端 | 新账号能登录，刷新后草稿还在 |
| 4 到 5 节 | GitHub Desktop、GitHub Pages 和 Supabase | 用 HTTPS 网址登录，附件可以上传、封存和开启 |
| 6 到 7 节 | Supabase 和 Resend | 定时清理运行，注册、找回密码和到期邮件按需启用 |
| 8 节 | Supabase 和备份工具 | 正式存放内容前完成一次独立备份和恢复 |

Supabase 托管账号、数据库、附件和服务端函数。GitHub Pages 托管网页，目标地址为 `https://kristinayuan.github.io/Dear-Someday/`。Resend 用于发送邮件。当前 `127.0.0.1:5173` 的账户 `preview@dearsomeday.test` 和测试数据在本机，云端会有自己独立的账号和数据。

## 1. 在 Supabase 创建云端项目

### 1.1 打开 Dashboard

1. 打开 [Supabase Dashboard](https://supabase.com/dashboard)，点击 **Sign in** 并登录。第一次使用时按页面提示创建 **Organization**。它是你用来管理项目的空间，可以用自己的名字命名。
2. 点击 **New project**。也可以直接打开 [创建项目](https://database.new)。选你的 Organization。
3. 填 **Project name**，例如 `Dear Someday`。在 **Database password** 生成一个强密码，保存到密码管理器，命名为“Dear Someday 数据库密码”。
4. 选 **Region**。如果表单显示 **Enable Data API**，保持开启，网站需要通过它调用数据库。点 **Create new project**，等项目创建完成再继续。

### 1.2 找到项目的三个值

进入刚创建的项目，按下面的表把值记下来。稍后会把同一个 Project URL 和 Publishable Key 填到本地预览配置和 GitHub Actions 仓库变量。

| 要找什么 | 在哪里看 | 填到哪里 |
| --- | --- | --- |
| **Project URL** | 项目顶部点 **Connect**，在应用接入示例中找到 Supabase URL，通常形如 `https://<project-ref>.supabase.co`。如果看到 `postgresql://` 开头的地址，切换到 **App Frameworks** | `VITE_SUPABASE_URL` |
| **Publishable Key** | 左下齿轮 **Project Settings → API Keys**，在 **Publishable key** 下复制以 `sb_publishable_` 开头的值 | `VITE_SUPABASE_PUBLISHABLE_KEY` |
| **Project ref** | 看项目的 Dashboard 地址栏，`/dashboard/project/` 后面、下一个斜杠前面的那段字符 | 终端命令中的 `YOUR_PROJECT_REF` |

浏览器和 GitHub Pages 前端只需要 Project URL 与 Publishable Key。数据库密码仅在数据库连接提示中输入。**Secret key、service role key、邮件密钥和维护密钥都留在服务端**，请勿把它们填进任何以 `VITE_` 开头的变量或提交到 GitHub。\
[Supabase API Keys 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)

## 2. 创建数据库结构和第一个登录账号

### 2.1 在 Mac 终端进入项目

按 **⌘ + 空格**，搜索 **终端**或 **Terminal** 并打开。将下面三行逐行粘贴到终端，每行按一次回车。

```bash
cd "$HOME/Documents/GitHub/Dear-Someday"
ls
node -v
```

列表里应有 `package.json` 和 `supabase`。如果你的文件夹在别处，替换第一行路径，也可以在终端输入 `cd ` 后把项目文件夹从 Finder 拖进去再回车。需要支持此项目的 Node.js，建议用 22.12 或更新的 LTS。新克隆的项目先运行 `npm ci` 安装依赖。

### 2.2 安装 Supabase 命令行并提交迁移

在终端逐行运行下面的命令。若第一行提示 `command not found: brew`，先按 Homebrew 官方安装说明安装，完成安装器显示的 **Next steps**，再打开终端重试。 [安装 Homebrew](https://docs.brew.sh/Installation)

```bash
brew install supabase
supabase --version
supabase login
```

`supabase login` 会提示在浏览器中授权。用刚创建云端项目的 Supabase 账号完成授权。如果终端要求输入验证代码，复制浏览器提供的代码回到终端粘贴。授权完成后，先关联云端项目。把 `YOUR_PROJECT_REF` 换成第 1 节记下的值，**只填那段字符**。

```bash
supabase link --project-ref YOUR_PROJECT_REF
```

如果提示 **Enter your database password**，输入创建项目时保存的数据库密码。输入时终端可能没有字符回显，按回车提交即可。若需要重新设置数据库密码，在项目里打开 **Database → Settings**，找到 **Reset database password**。

接着预览将应用的迁移。看 `Target` 一行是否显示你的云端项目，首次部署应看到 `supabase/migrations` 中所有以 `202612...` 开头的迁移文件。预览不会应用迁移。已有数据库如果提示 **Remote database is up to date**，可以跳到第 2.3 节。

```bash
supabase db push --remote --dry-run
```

如果预览报 `Invalid db.major_version: 16`，检查项目里的 [`supabase/config.toml`](../supabase/config.toml)。Supabase CLI 3.5 会先校验这份项目配置，即使你指定了 `--remote`。Dear Someday 当前使用 `[db]` 下的 `major_version = 17` 和 `[auth.email]` 下的 `enabled = true`。换用更新后的项目文件，再重跑预览。这两个配置项的调整不会修改云端项目。

确认预览中的项目和文件正确后，再执行下面的命令。CLI 如果询问是否继续，输入 `y` 回车。它会创建胶囊、权限、账户资料和附件所需的数据库结构。后续部署新版本时也可用这两条命令先预览、再应用。已经应用过的迁移会自动跳过。

```bash
supabase db push --remote
```

回到 Supabase Dashboard，在 **Storage → Files** 查看 `capsule-files`。迁移会创建这个 bucket。它应为私有，**Public bucket** 应关闭。\
[Homebrew 安装命令](https://formulae.brew.sh/formula/supabase) · [Supabase CLI 远端项目说明](https://supabase.com/docs/guides/local-development/local-and-hosted-projects) · [Supabase CLI 3 配置变更](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)

### 2.3 在 Dashboard 手动创建你的第一个账号

这一步可以在没有发信域名和 SMTP 的情况下完成。

1. 在 Supabase 项目左侧点 **Authentication → Users**。
2. 点右上角 **Add user → Create new user**。
3. 输入你想用来登录 Dear Someday 的真实邮箱，另设一个至少 8 字符的应用登录密码。勾选 **Auto Confirm User**，然后点 **Create user**。
4. 用户列表里应出现你的邮箱。可点开这一行确认邮箱已验证。这个邮箱和密码用于 Dear Someday 登录，与终端使用的数据库密码分别保存。
5. 如果目前只有你使用，可以在 **Authentication → Sign In / Providers** 的用户注册设置里关闭 **Allow new users to sign up**。你刚创建的账号仍可登录。想开放自助注册时，先完成第 7 节邮件设置，再开启这一项。邮箱提供商的 **Confirm email** 可以继续开启。

[Supabase 用户管理](https://supabase.com/docs/guides/auth/users) · [注册与确认设置](https://supabase.com/docs/guides/auth/general-configuration)

### 2.4 启用当前密码校验

1. 在 Supabase Dashboard 打开你的项目，进入 **Authentication → Sign In / Providers → Email**。
2. 开启 **Require current password when changing password**，点击 **Save**。本地 Supabase 使用 `supabase/config.toml` 中的 `require_current_password = true`。云端项目需要单独开启这一项。
3. 更新已有站点时，先发布包含三栏 **Change password** 表单的网页，再开启云端校验。数据库迁移 `202612030006_fixed_login_email.sql` 会固定登录邮箱，并拦截已有的邮箱变更链接。部署数据库迁移见第 2.2 节。

直接向 Supabase Auth 请求换邮箱时，Auth 可能先发送邮件。数据库会拒绝写入新邮箱，邮件链接无法完成变更。

[Supabase 密码安全设置](https://supabase.com/docs/guides/auth/password-security#require-current-password-when-changing-password)

## 3. 在 Mac 上验证云端登录

打开一个新的终端标签页，进入项目目录。第一次设置云端预览时，运行下面两行，创建独立的配置文件。已有的 `5173` 本机测试预览可以继续使用。如果 `.env.cloud-preview.local` 已经存在，跳过复制，直接打开它核对。

```bash
cd "$HOME/Documents/GitHub/Dear-Someday"
cp -n .env.example .env.cloud-preview.local
```

1. 在 VS Code 的文件列表打开 `.env.cloud-preview.local`。填入第 1.2 节复制的值。每个变量单独一行，等号两侧无需空格。将下方两个示例值换成你自己的值后保存。这个文件只在本机使用。

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
   ```

2. 在项目终端运行下面这条命令。等终端显示 **Local** 地址，在普通浏览器打开 [云端登录测试页](http://127.0.0.1:5174/)。使用完整的 `http://127.0.0.1` 地址，并保留这个终端运行。

   ```bash
   npm run dev -- --mode cloud-preview --host 127.0.0.1 --port 5174 --strictPort
   ```

3. 在页面点 **Sign in**，用第 2.3 节创建的邮箱和密码登录。成功会进入 **Home**。
4. 点 **New capsule**，写一个标题和几句测试正文。看到 **Saved** 后，打开 **Drafts**，刷新并确认测试草稿还在。也可在 Supabase 的 **Authentication → Users** 查看该用户的 **Last sign in**。
5. 用完临时预览，可在对应终端按 **Control + C**。如果系统提示 `5174` 已被占用，把启动命令里的 `5174` 改成 `5175`，然后打开终端显示的新地址。附件通过第 5 节部署的文件函数处理，按第 5.3 节验证。

如果页面空白、出现 **Failed to fetch** 或显示 **Connect Supabase to enable accounts**，先检查 `.env.cloud-preview.local` 是否有两行独立配置。`VITE_SUPABASE_URL` 这一行只填 Project URL。保存后按 **Control + C** 停止当前预览，再用第 2 步的命令重启。若显示 **Invalid login credentials**，回到云端项目的 **Authentication → Users** 核对账号、确认状态和项目。如果能登录但 **Home** 加载报错，回到第 2.2 节确认数据库迁移已应用，并核对项目的 Data API 处于开启状态。\
[Vite 环境变量优先级](https://vite.dev/guide/env-and-mode.html#env-loading-priorities)

## 4. 在 GitHub Pages 发布网页

如果你已经在第 3 节用云端账户登录成功，可以直接从这里开始。GitHub 读取 `kristinayuan/Dear-Someday` 仓库的 `main` 分支，通过仓库里的 `.github/workflows/pages.yml` 构建并发布网页。

### 4.1 将代码放到 GitHub 仓库

1. 打开 [GitHub Desktop 下载页](https://desktop.github.com/download/) 安装并登录账号 `kristinayuan`。菜单选 **File → Add Local Repository → Choose**，选择 `Dear-Someday` 文件夹，再点 **Add Repository**。
2. 在 **Changes** 检查要提交的文件。应用代码、`.github/workflows/pages.yml`、迁移、文档和 `.env.example` 可以提交。`.env.cloud-preview.local`、`.env.development.local`、`.supabase/`、`node_modules/` 和 `dist/` 由 Git 忽略。输入提交说明，点击 **Commit to main**。
3. 第一次上传时，点 **Publish repository**。用账号 `kristinayuan` 下名称完全一致的 `Dear-Someday` 仓库。GitHub Free 要求仓库公开才可使用 Pages。个人 GitHub Pro 支持私有仓库发布，网页本身仍是公开的网址。按你的套餐和选择设置 **Keep this code private**，再点 **Publish Repository**。仓库已有远端时用 **Push origin**。
4. 打开 [Dear-Someday 仓库](https://github.com/kristinayuan/Dear-Someday)，确认 `main` 分支有 `.github/workflows/pages.yml`。网页公开后仍需登录才能访问 Supabase 中的私人胶囊。

[在 GitHub Desktop 发布仓库](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop) · [GitHub Pages 的仓库可见性要求](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)

### 4.2 启用 Pages 并填写构建变量

1. 在 GitHub 仓库页点 **Settings → Pages**。在 **Build and deployment → Source** 选择 **GitHub Actions**。使用仓库自带的工作流即可。**Custom domain** 留空，网址会使用自带的 `github.io` 域名。
2. 在同一仓库点 **Settings → Secrets and variables → Actions → Variables**。点击 **New repository variable**，按下表分别添加两条。值用第 1.2 节复制的内容，直接粘贴即可。

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | Supabase **Project URL**，形如 `https://<project-ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase **Publishable Key**，以 `sb_publishable_` 开头 |

3. 点仓库顶部 **Actions → Deploy to GitHub Pages → Run workflow**，选 `main` 后点绿色的 **Run workflow**。首次推送触发的旧运行如果因为变量缺失而失败，完成第 2 步后重新运行即可。
4. 等 **build** 和 **deploy** 两个任务变绿。在 **Settings → Pages** 点 **Visit site**，也可直接打开 [Dear Someday](https://kristinayuan.github.io/Dear-Someday/)。用第 2.3 节创建的账号登录。发布后推送到 `main` 会自动重新构建。

[GitHub Pages 自定义工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) · [添加 GitHub Actions 仓库变量](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)

### 4.3 把正式网址告诉 Supabase Auth

在 Supabase 项目打开 **Authentication → URL Configuration**，完成以下设置。

1. **Site URL** 填 `https://kristinayuan.github.io/Dear-Someday`，末尾不加斜杠。点 **Save changes**。
2. 在 **Redirect URLs** 点 **Add URL**，分别加入下面两个地址，再保存。回调地址中的 `/auth/callback/` 需要保留末尾斜杠。

   ```text
   https://kristinayuan.github.io/Dear-Someday/auth/callback/
   https://kristinayuan.github.io/Dear-Someday/auth/callback/?mode=reset
   ```

3. 日常从正式网址发起注册或密码重置。部署后，打开一个胶囊链接并直接刷新，确认仍能回到该胶囊。GitHub Pages 通过自定义 `404.html` 提供动态路由的页面入口，地址栏会保留原链接。

[Supabase 登录回调配置](https://supabase.com/docs/guides/auth/redirect-urls) · [GitHub Pages 自定义 404 页面](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site)

## 5. 部署附件函数并验证封存

### 5.1 填写网页来源和提醒链接地址

1. 在 Supabase Dashboard 进入同一项目。点 **Edge Functions → Secrets**，找到 **Add new secrets**。
2. 新增下表两条并点击 **Save**。附件函数校验浏览器发送的来源。提醒邮件使用完整网站地址来生成胶囊链接。

   | Key | Value |
   | --- | --- |
   | `APP_ORIGIN` | `https://kristinayuan.github.io` |
   | `APP_URL` | `https://kristinayuan.github.io/Dear-Someday` |

用第 4 节的正式网址测试附件。要改上传限制时，也在 **Edge Functions → Secrets** 添加以下可选项。数字以字节为单位。

| Key | 默认值 | 含义 |
| --- | --- | --- |
| `MAX_FILE_BYTES` | `10485760` | 单文件 10 MiB。应用代理上限 20 MiB，Storage 的项目文件限制也要够用 |
| `ACCOUNT_QUOTA_BYTES` | `262144000` | 每账号 250 MiB，包含上传中和保留期中的文件 |
| `FILE_TYPES` | `*` | 允许的文件类型。也可填写逗号分隔的 MIME，例如 `image/*,application/pdf` |

Supabase 会向函数注入项目密钥。这里无需另外创建或复制 Supabase service role key。\
[Supabase Edge Function Secrets](https://supabase.com/docs/guides/functions/secrets)

### 5.2 从项目目录部署两个函数

回到之前关联过云端项目的终端，运行下面两条命令。

```bash
supabase functions deploy vault --use-api --no-verify-jwt
supabase functions deploy maintenance --use-api --no-verify-jwt
```

两条命令完成后，回到 **Edge Functions** 应能看到 `vault` 和 `maintenance`。如果部署命令显示目标项目，请核对与第 1 节相同。这里使用 API 打包，无需启动 Docker。鉴权由函数自己执行，`vault` 验证 Supabase 用户会话，`maintenance` 验证第 6 节生成的维护密钥。\
[Supabase 函数部署](https://supabase.com/docs/guides/functions/quickstart) · [函数鉴权](https://supabase.com/docs/guides/functions/auth)

### 5.3 做一次短时胶囊测试

1. 打开第 4 节的 GitHub Pages 地址登录。需要调整时区时，去 **Settings → Preferences** 选择 **Time zone**，例如 `Asia/Shanghai`。选择后会自动保存。
2. 新建一个测试胶囊，写短句、上传一个小图片或文本文件，确认它出现在 **Attachments**，并能在草稿里下载。
3. 在 **Opening → On a date** 选择几分钟之后的当地日期和时间。点 **Seal away**，勾选 **Seal immediately**，再确认。封存后正文和附件应锁住。到期出现 **Ready to open** 后，点 **Break the seal**，确认正文和附件可用。
4. 如需确认账号隔离，可在 Supabase **Authentication → Users** 按 2.3 创建另一个测试账号，用无痕窗口登录，然后粘贴第一个账号的胶囊链接。第二个账号应看不到该胶囊。

上传失败时，先比较浏览器地址栏的完整来源和 `APP_ORIGIN`，再到 **Edge Functions → vault → Invocations** 查看对应请求。

## 6. 配置定时清理

这一步启用最近删除到期清理和待发送提醒任务。胶囊的时间锁由数据库判断，按时开启与定时清理分别运行。

### 6.1 生成维护密钥

在 Mac 终端运行下面的命令。

```bash
openssl rand -hex 32
```

复制输出的整行，放入密码管理器。回到 Supabase **Edge Functions → Secrets**，新增 `MAINTENANCE_SECRET`，值就是这一整行，点 **Save**。

### 6.2 启用 Cron、pg_net 和 Vault

1. 在 Supabase **Integrations → Cron** 打开 Cron 集成，按页面提示启用 `pg_cron`。
2. 在 **Database → Extensions** 搜索 `pg_net` 并启用。若 Cron 页面已经启用它，直接继续。
3. 打开 **Integrations → Vault**，在秘密列表中新增下表的两条内容。每条分别填 **Name** 和 **Secret** 后保存。这里是数据库定时任务读取密钥的地方，和刚才的 Edge Functions Secrets 各存一份。也可直接打开 [Vault](https://supabase.com/dashboard/project/_/integrations/vault) 后选择你的项目。

   | Name | Secret |
   | --- | --- |
   | `someday_maintenance_url` | 用第 1 节的 Project URL 拼上 `/functions/v1/maintenance` |
   | `someday_maintenance_secret` | 第 6.1 节生成的同一整行 |

### 6.3 添加每分钟任务

打开 **SQL Editor → New query**，复制下面整个代码块，点击 **Run**。其中的密钥会从 Vault 读取，代码可以原样粘贴。

```sql
select cron.schedule('dear-someday-maintenance', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='someday_maintenance_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name='someday_maintenance_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 90000
  );
$job$);
```

结果会返回任务 ID。稍等一分钟，在 **Integrations → Cron** 找到 `dear-someday-maintenance` 并查看运行历史。再到 **Edge Functions → maintenance → Invocations** 找到最近的 POST，确认 HTTP 状态为 **200**。如果函数返回 **403**，核对 Vault 和 Edge Functions Secrets 里的两份维护密钥是否一致。\
[Supabase Cron](https://supabase.com/docs/guides/cron) · [pg_net 扩展](https://supabase.com/docs/guides/database/extensions/pg_net) · [Supabase Vault](https://supabase.com/docs/guides/database/vault)

## 7. 配置邮件

**注册验证和找回密码**由 Supabase Auth 通过 SMTP 发送。**胶囊到期提醒**由 `maintenance` 函数调用 Resend API。这两类邮件共用发信域名，凭据分别配置。暂时只用手动创建的账号，可以先停在第 6 节。

### 7.1 在 Resend 验证发信域名

1. 在 [Resend](https://resend.com/) 注册或登录，打开 **Domains → Add Domain**。
2. 填你能管理 DNS 的域名或子域名，例如 `mail.yourdomain.example`。这里用你自己的实际域名。发信域名可以与 Dear Someday 的 `github.io` 网页域名不同。
3. Resend 会显示待添加的 **Type / Name / Value**。打开购买或托管该域名的网站，进入该域名的 **DNS Records**，逐条添加 Resend 为发送列出的记录。DNS 页面若会自动附加主域名，保存时核对最终完整名称与 Resend 的要求一致。已有收件 MX 可保持原样。
4. 回到 Resend 点 **Verify DNS Records**，等域名显示 **Verified**。给 Dear Someday 用的发件地址必须属于这个已验证的域名，例如验证的是 `mail.yourdomain.example`，发件地址可为 `letters@mail.yourdomain.example`。
5. 打开该域名设置，在 **Tracking** 中保持 **Click Tracking** 关闭，验证和重置链接会直接指向你的站点。

[Resend 添加和验证域名](https://resend.com/docs/add-a-domain) · [Resend 跟踪设置](https://resend.com/docs/dashboard/domains/tracking)

### 7.2 为 Supabase Auth 配 SMTP

1. 在 Resend 左侧点 **API Keys → Create API Key**。Name 填 `Dear Someday Auth`，权限选 **Sending access**，域名选第 7.1 节已验证的域名，保存。复制生成的 `re_` 开头的 key，保存到密码管理器。
2. 在 Supabase 打开该项目，点 **Authentication → Email → SMTP Settings**。如果 **Email** 位于 **Notifications** 分组，从那里进入。开启 **Enable custom SMTP**。
3. 按下表填写并点 **Save**。

   | Supabase 字段 | 填什么 |
   | --- | --- |
   | Sender email address | 你在已验证域名下的发件邮箱，例如 `letters@mail.yourdomain.example` |
   | Sender name | `Dear Someday` |
   | Host | `smtp.resend.com` |
   | Port | `465` |
   | Username | `resend` |
   | Password | 第 1 步的 **Dear Someday Auth** key |

4. 在 **Authentication → Sign In / Providers → Email** 确认 **Confirm email** 和第 2.4 节的当前密码校验已开启。若要让他人自行创建账号，邮件测试通过后再启用 **Allow new users to sign up**。按需要在 **Authentication → Rate Limits** 检查邮件发送限流。

[Resend 与 Supabase SMTP](https://resend.com/docs/send-with-supabase-smtp) · [Supabase 自定义 SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

### 7.3 修改邮件模板

进入 Supabase 的 [Email Templates](https://supabase.com/dashboard/project/_/auth/templates)，选中你的项目。逐个打开以下模板，把相应的 **Subject** 和 **Body** 填入后保存。HTML 内的 `{{ .SiteURL }}` 和 `{{ .TokenHash }}` 要原样保留。Supabase 会填入第 4.3 节保存的正式网址和一次性验证值。

**Confirm sign up**\
Subject 填 `Confirm your Dear Someday email`。把下面这一行粘贴到 **Body**。

```html
<p><a href="{{ .SiteURL }}/auth/callback/?token_hash={{ .TokenHash }}&amp;type=signup">Confirm your email</a></p>
```

**Reset password**\
Subject 填 `Reset your Dear Someday password`。把下面这一行粘贴到 **Body**。

```html
<p><a href="{{ .SiteURL }}/auth/callback/?token_hash={{ .TokenHash }}&amp;type=recovery">Reset your password</a></p>
```

测试时从正式网址点 **Forgot password?**，用一个你可访问的测试邮箱收信。点击链接后应进入 Dear Someday 的新密码页，并能用新密码登录。已登录时也可从 **Settings → Account → Change password → Forgot password?** 发送链接。需要开放注册时，另用一个邮箱走完 **Sign up** 和确认链接。\
[Supabase 邮件模板与变量](https://supabase.com/docs/guides/auth/auth-email-templates)

### 7.4 启用胶囊到期邮件

1. 回到 Resend **API Keys → Create API Key**，另建 `Dear Someday Reminders`，权限仍选 **Sending access** 并选同一个发信域名。复制新的 key。
2. 在 Supabase **Edge Functions → Secrets** 新增两条并保存。这两条填在函数 Secrets，SMTP 设置继续使用第 7.2 节的 key。

   | Key | Value |
   | --- | --- |
   | `RESEND_API_KEY` | `Dear Someday Reminders` 的 key |
   | `REMINDER_FROM` | 例如 `Dear Someday <letters@mail.yourdomain.example>`，换成你的发件地址 |

3. 在 Dear Someday **Settings → Preferences** 确认 **Email reminders** 开启。创建一个几分钟后到期的新测试胶囊，在编辑器勾选 **Email reminder**，封存后等它进入 **Ready to open**。收到邮件再点 **Break the seal**，因为已开启的胶囊不会再排队等待到期提醒。
4. 邮件默认没有私密正文。打开邮件链接，确认能回到你部署的正式站点和该胶囊。未收到时，在 **Edge Functions → maintenance → Invocations** 核对任务，再查看 [Resend Logs](https://resend.com/logs) 的发送结果。\
   [Resend 发送权限](https://resend.com/changelog/new-api-key-permissions) · [Resend 幂等键](https://resend.com/docs/dashboard/emails/idempotency-keys)

## 8. 建立独立备份并演练恢复

个人导出在 **Settings → Privacy and backup**，ZIP 含版本化 manifest、可读 Markdown、原始附件及允许公开的元数据。完整恢复需要可信维护者的数据库和附件备份。备份包含封存内容，维护者能够读取。

1. 选择加密异地存储、备份周期和删除数据保留周期，向账户使用者披露保留周期。为备份机准备加密临时磁盘、Python 3.11+、兼容 PostgreSQL 客户端 `psql/pg_dump/pg_restore`、`age` 和 AWS CLI。在 Supabase 项目顶部点 **Connect → Session pooler**，从连接参数获取 `PGHOST`、`PGPORT`、`PGUSER` 和 `PGDATABASE`。使用 `PGPASSFILE` 指向仅自己可读的密码文件，或使用 PG service 配置。支持 IPv6 的备份机也可选 **Direct connection**。 [Supabase 数据库连接方式](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. 在 Supabase **Storage → Configuration → S3** 启用 S3 protocol，创建专用于备份的 **Access Key**。在同页取得 **S3 Endpoint** 和 **Region**。通过 AWS CLI profile 配置 Access Key ID、Secret Access Key 和 Region，并把 S3 Endpoint 填给 `SOMEDAY_STORAGE_ENDPOINT`。生成 age 密钥对，并把解密私钥与备份分开保管。 [Supabase S3 设置位置](https://supabase.com/docs/guides/storage/management/download-objects)
3. 在维护窗口暂停应用写入和 Cron；等待在途请求完成。运行备份。命令保存应用数据、Auth 用户/身份/MFA、编号计数器、关联、删除状态和已完成的 Storage 对象。保存一份对应的代码版本以及加密的 SMTP、Auth、Cron、Edge 和域名配置。新项目上的用户需要重新登录。

   ```bash
   python3 scripts/recovery.py backup /secure/backup/dear-someday.age --recipient AGE_PUBLIC_KEY
   python3 scripts/recovery.py verify /secure/backup/dear-someday.age --identity /secure/keys/age-identity.txt
   ```

4. 将加密文件复制到独立存储，并记录可靠的哈希或签名供恢复时校验来源。测试恢复时建一个独立的空 Supabase 项目，使用对应代码版本的迁移创建应用 schema 与私有 bucket。保持目标前端、注册和 Cron 关闭。将 PG 与 S3 环境切换到**目标**，用可信的备份运行恢复。恢复脚本会拒绝非空数据库，验证文件路径、大小、SHA-256、账户关系和编号约束，再比对记录数及关键记录摘要。失败时保留目标离线，分析失败后重建空目标再演练。

   ```bash
   python3 scripts/recovery.py restore /secure/backup/dear-someday.age --identity /secure/keys/age-identity.txt
   ```

5. 在目标查验账户、原定开启时刻、随机日期的权限隔离、源已删除的引文、编号计数器、原始附件下载。连接邮件前先检查已发送的通知任务，配置完毕再开放读写。记录每次演练结果，监控容量、过期、维护失败和托管项目暂停。\
   [Supabase 数据库备份](https://supabase.com/docs/guides/platform/backups) · [Supabase 项目迁移](https://supabase.com/docs/guides/platform/migrating-within-supabase) · [Storage S3 认证](https://supabase.com/docs/guides/storage/s3/authentication)

## 本地验证命令

```bash
npm ci
npm run build
npm run test:db
python3 scripts/test-contrast.py
deno check supabase/functions/vault/index.ts supabase/functions/maintenance/index.ts
```

`test:db` 需要 PostgreSQL 16 CLI 和 Python 3.11+。它建立临时数据库，测试两个账户、时间锁、投影、并发、附件授权、通知幂等以及独立数据库恢复。Auth 用户记录和对象传输使用本地测试环境。生产 Supabase Auth、Storage、实际邮件投递和 S3 恢复按前面的步骤在隔离环境验收。
