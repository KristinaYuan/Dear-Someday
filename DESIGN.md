# Dear Someday

> Product & Design Specification · v1.0

**Tagline:** Until today becomes a memory.

**Design language:** Between Two Skies

本文是供 Codex 实现的产品与技术设计文档。说明使用中文，产品界面统一使用简洁英文；用户创建的内容支持任意语言，尤其是中英文混排。本文不是已实现或已测试的代码。

## 1. Product vision

Dear Someday是私人时间胶囊与跨时通信档案馆。用户可以记录文字、图片、文件，选择未来的开启时间，将内容封存；到期后亲手开启、回复，并在新的胶囊中引用过去的记录。它不是普通日记、待办工具或社交平台，不需要 AI API。

- 网站名：Dear Someday；新建标题的默认占位文字为 `Dear Diary,`，正文编辑区初始留空。
- 即时回复正文占位为 `Dear Yesterday,`。寄往未来的关联胶囊标题占位为 `Dear Someday,`。
- 私人、安静、长期可用；没有签到、连续记录目标、社交排名或催促记录的机制。
- 时间锁、隐私与数据完整性优先于装饰和动画。

## 2. Information architecture

| Navigation | 功能 |
|---|---|
| Home | 待开启胶囊、最近即将到期的胶囊、简洁统计、创建入口 |
| Archive | 全部可见胶囊；状态、类别、标签、日期筛选；搜索、排序、列表/卡片切换 |
| Timeline | 按封装日期或预定开启日期浏览；显示 Today 标记 |
| Collections | 浏览默认类别，管理自定义类别；按类别浏览 |
| Correspondence | 浏览回复、关联胶囊、长期对话 Threads |
| Constellations | 胶囊引用关系星图（后续阶段） |
| Drafts | 继续编辑处于 Draft 状态的草稿，并查看自动保存状态 |
| Recently Deleted | 恢复、永久删除、剩余保留时间 |
| Settings | 账户、显示名称和头像、主题、时区、邮件、隐私、隐藏胶囊管理、备份导出 |
| Guide | 设置下方的使用指南，解释胶囊状态、开启计划、可见性、写作与回复以及各页面 |
| Account statistics | 通过侧栏账户名进入；显示可见胶囊、收藏、附件及状态和类别分布，可进入对应档案筛选。右上角账户菜单提供 Go to settings 和 Log out |

桌面使用简洁侧栏与主内容区；移动端使用收起式导航，创建入口保持易达。Home 不是宣传落地页：登录后优先展示实际胶囊，不用大幅 hero 挤占内容空间。未登录页仅保留品牌、必要说明与登录入口。详情页有稳定深链接，刷新后仍能恢复位置；从详情返回档案时保留搜索和筛选。

## 3. Capsule lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Grace: Seal away
    Grace --> Draft: Withdraw
    Grace --> Sealed: Grace ends
    Grace --> Ready: Open time arrives
    Sealed --> Ready: Open time arrives
    Ready --> Opened: Break the seal
```

删除是独立的软删除维度，不是上述状态的替代。恢复后按服务器当前时间和原始记录重新计算状态。

| State | 正文/附件可读 | 正文/附件可编辑 | 行为 |
|---|---|---|---|
| Draft | 是 | 是 | 自动保存、封装、删除 |
| Grace period | 是 | 是 | 修改、撤回、立即结束缓冲期 |
| Sealed | 否 | 否 | 等待、管理允许的外部元数据、删除 |
| Ready to open | 否 | 否 | 主动开启、删除 |
| Opened | 是 | 否 | 阅读、回复、引用、导出、删除 |

### 3.1 Timing rules

- 使用服务器 UTC 时间判定权限；数据库使用 `timestamptz`，界面按用户时区显示。保存原始 IANA 时区与用户选择的日期/时间，避免跨时区改变预定开启瞬间。
- 默认封装后 24 小时可修改；可选择立即封存。缓冲截止为 `min(first_sealed_at + 24h, unlock_at)`，普通编辑不延长缓冲。
- 开启时间必须晚于封装时刻。若不足 24 小时，抵达开启时间即结束缓冲，进入 Ready。
- 缓冲期可编辑内容与开启设置；不得利用调整开启时间延长最初 24 小时的上限。撤回草稿保留已分配编号和原始缓冲上限，撤回后仅可在该上限前重新编辑/封装；若不想保留该限制，可删除并创建一份独立新草稿。撤回草稿不得无限期保留可读内容：上限到达时按原有开启设置重新封存（界面须明确提示）。普通未曾封装的草稿不受该限制。
- 封存后不得修改标题（若标题已封存）、正文、附件、开启时间或随机范围；允许修改外部类别、标签、收藏等不影响锁定语义的信息。
- 到期不自动展示正文；用户主动点击 `Break the seal` 后服务器原子记录 `opened_at`，再返回内容。重复开启请求幂等。
- 无最晚开启期限。Ready 状态可无限期保留。已开启正文保持原样，后续内容以回复附加。
- 删除不重置时间、编号或权限。最近删除默认保留 30 天；恢复时不读取锁定内容。彻底删除须二次确认。

### 3.2 Opening schedule

- 新账户默认时区为 `Asia/Shanghai`（UTC+8）。可以在 Settings 更改账户时区，也可以为单个胶囊选择其他时区。
- `On a date`：日期及可选时刻；日期输入显示为 `MM/DD/YYYY`。仅选日期默认所选时区 00:00，明确显示。
- `After a while`：相对时长，如 100 days、1 year；月/年按日历计算，确认时展示实际日期。
- `Special date`：用户自定义纪念日、生日、毕业日等快捷预设。
- `Surprise me`：用户指定未来日期区间，服务器在封装时随机选定开启日期并持久化；不得因刷新、恢复或跨设备而变化。具体日期不返回客户端，包括 API、排序、倒计时、邮件预告和导出元数据；可显示允许公开的时间范围。到期后才揭示日期。缓冲期修改区间需显式重新抽取，且不延长缓冲期。

### 3.3 Visibility

| Mode | 到期前的展示 |
|---|---|
| Normal | 公开标题、类别、允许公开的日期、倒计时 |
| Quiet | 同 Normal，但隐藏倒计时及进度 |
| Mystery | 隐藏标题、类别、附件细节与关联；仅显示允许公开的开启日期/区间 |
| Forgotten | 不出现在常规列表、搜索、统计、时间轴、星图及预告中；到期后出现 |

公开倒计时在剩余不足 24 小时时显示小时或分钟，例如 `12h left` 和 `30min left`。

Settings 提供 `Hidden capsules` 管理入口，展示最少必要信息并允许删除。可见性不能解除时间锁。所有视图、搜索、链接与通知必须使用同一权限投影。已开启后仍可通过隐私设置控制通知预览等外部展示。

## 4. Capsule editor

沉浸式富文本编辑器，避免把页面设计成密集表单。顶部显示返回、保存状态；正文区域留白充分；底部或侧栏提供类别、标签、开启计划、可见性、封装样式和邮件提醒。明确保存/上传失败状态，未保存时离开应提醒。

- 支持标题、段落、粗体、斜体、下划线、删除线、标题层级、列表、引用、链接、撤销重做。
- 图片支持文件选择、拖拽和粘贴截图；行内展示，可添加说明和替代文本；原图保留。
- 附件支持多文件、上传进度、取消、重试、下载；文件大小/类型/账户配额可配置，超限清晰报错。禁止直接执行用户上传的 HTML/SVG 等活跃内容。
- 正文可空，允许纯图片或附件胶囊；完全空白时提示确认或禁止封装。
- 自动保存草稿，云端为权威；处理断网、重试和多设备版本冲突，不静默覆盖。离线草稿若启用，应明确本地隐私风险、在封装/退出时清理缓存。
- `Dear Diary,` 是标题输入框的占位符。标题可选，未填写标题的草稿卡片显示 `Dear Diary`。新草稿有标题、正文、已上传附件、引用或快照时才进入档案、草稿列表及统计。
- 封装确认界面显示开启日期或随机范围、修改截止时间、可见性，以及封存后不可读的规则。关键确认不能被诗意文案替代。

### 4.1 Moment snapshot

可折叠、默认不展开的 `At the time of writing` 区域。可选字段：Date、Somewhere、Soundtrack、Currently reading、Weather、Feeling、A little obsession，以及自定义字段。除日期外手动填写，不调用定位、音乐、天气 API。快照属于封存正文，不提前公开；不强制填写任何字段。

### 4.2 Capsule appearance

`Letter`、`Postcard`、`Notebook`、`Keepsake`、`Photograph`、`Mystery parcel` 六种封装外观。仅改变视觉，不改变可存储内容或权限。可选蜡封、邮票、信纸；默认样式即可完成操作，不增加必填步骤。类别图标与胶囊外观独立。

## 5. Archive and organization

- 默认类别为 Letters、Memories、Predictions、Thoughts、Dreams、Miscellaneous；可分配胶囊并浏览，由服务端禁止编辑或删除。自定义类别可增删改并调整颜色与图标。删除自定义类别时胶囊归入 Uncategorized，不级联删除。
- 账户统计使用 Archive 的权限投影。到期前的 Forgotten 胶囊不计入统计；类别、附件和收藏统计仅使用允许公开的字段。
- 每个胶囊可有一个主类别、多个标签、收藏状态；分类不应替代引用关系。
- 支持按创建、封装、预定开启、实际开启、剩余时间排序；随机隐藏日期不得参与可推断日期的排序。
- 支持状态、类别、标签、时间区间和允许公开的附件存在性组合筛选。
- 搜索支持编号、公开标题、类别、标签；正文、附件名称、快照仅在 Draft、Grace、Opened 可读时搜索；Ready 未开启不得搜索正文。回复仅在有权限阅读时搜索。隐藏胶囊按可见性规则排除。
- 搜索结果、摘要、高亮、计数、建议词、API 与索引都不得泄露封存内容。中英文搜索可先用规范化子串匹配，再按需要增加 PostgreSQL trigram/全文检索；避免将中文全文检索视为默认英文词干索引即可解决的问题。
- Timeline 支持 `Sealed on` / `Opens on` 切换、年份/月分组及 Today 标记；实际开启日期可在详情或过滤器查看。`Scheduled openings` 按账户时区统计可公开开启日期的胶囊，提供未来 7 天、30 天、3 个月、12 个月和 5 年，分别按日、月或年显示。默认显示未来 30 天。On This Day、Surprise Me（随机重读已开启胶囊）、时间统计属于可选扩展。

## 6. Opening experience

到期卡片变为粉色，显示 `Ready to open`；开启页展示允许公开的编号、封装日期、等待时长。点击 `Break the seal` 后先完成服务端权限转换，再播放简短蜡封开启/信纸展开动画。失败时保持未开启或根据服务器实际状态恢复；不提前渲染正文。支持跳过动画和系统 reduced motion；已开启后直接进入阅读页，不重复强制播放。

阅读页面正文与元数据层级清晰，支持原图查看、附件下载、专注阅读。显示预定开启时间与实际开启时间。没有开启期限，也不因长时间不登录而自动打开。

## 7. Correspondence and references

### 7.1 Permanent numbering

每个账户独立递增编号：`#0001`、`#0002`，超过四位自然扩展。首次封装由服务器事务原子分配；普通草稿不占正式编号。撤回、修改、恢复不改变编号；永久删除后不回收编号。数据库使用 UUID 主键、`UNIQUE(user_id, serial_number)`，编号只是显示标识，不作为授权凭证。计数器不得因删除或导入而倒退。

### 7.2 Replies

- `Reply to yesterday`：在已开启胶囊下追加即时回复；可多次回复，支持富文本、图片、附件和引用；不改变原始正文。显示创建和编辑时间，独立删除/恢复。子编号如 `#0001-R01`，不重复使用。
- `Write to tomorrow`：从已开启胶囊创建新的独立草稿，自动建立 reply-to 关系；封装时获得自己的编号与开启日期。
- 阅读页可以蓝色展示 Then 原文、粉色展示 Now 回复；桌面双栏可选，移动端纵向排列。回复多时按时间排序。

### 7.3 References

在富文本中输入 `#` 触发引用建议，兼容常规文字输入及 Markdown 标题；支持编号、标题、类别、日期搜索。可通过菜单显式插入引用。使用结构化 editor node，而非仅依赖正则解析显示文字。

| Type | 行为 |
|---|---|
| Reference | 可点击编号和有权限显示的标题 |
| Quotation | 选中已开启正文中的段落，保存静态快照与来源 UUID/编号 |
| Embedded card | 展示经过权限过滤的胶囊摘要卡片 |

允许引用封存胶囊的公开元数据，但不得引用未开启正文；Mystery/Forgotten 按可见性过滤。引用也可指向即时回复的子编号（仅在有权限读取时）。正文封存后其引用与快照不可修改。来源删除后显示 `No longer in the archive`，静态引用仍留在引用者正文中；永久删除确认需说明已经复制到其他胶囊的引文不会自动消失。删除后不得借缓存的动态卡片读取来源。导出/导入需保留关系与失效引用标记。

### 7.4 Echoes, Threads, Constellations

- `Echoes`：详情页中的反向链接，区分引用、引文、延时回复。来自未开启胶囊的内部关联默认不显示，不能从反链计数推断隐藏关系。
- `Threads`：用户可主动建立长期对话主题，跨年份关联多个胶囊；独立于类别。仅展示可公开的成员与关系；删除 Thread 不删除胶囊。
- `Constellations`：关系图，节点是胶囊，边是有向引用/回复。支持缩放、拖动、点击节点、按年份/类别过滤、高亮邻居。仅从服务端返回可见节点与可见边构建图；不加载隐藏关系再在前端过滤。无图形访问能力时提供等价列表。图谱属于扩展功能，不影响核心引用实现。

## 8. Visual system — Between Two Skies

以温暖纸白为底、雾霾蓝与褪色玫瑰粉为双主色。蓝色象征封存与远方，粉色象征抵达与回忆。Editorial 排版、信笺、邮戳、纸张、细线插画；避免大面积渐变、强玻璃拟态、过重阴影、过多圆角及满屏装饰。图标统一使用线性图标（如 Lucide），品牌插画可使用轻量 SVG。优先内容密度与可读性。

### 8.1 Color tokens

| Token | Light | Dark | 用途 |
|---|---|---|---|
| `background` | #F9F5EF | #1E252F | 主背景 |
| `surface` | #FFFCF8 | #27313E | 内容面板 |
| `text` | #49454A | #E5D7D9 | 正文 |
| `muted` | #706970 | #AAB7C5 | 辅助文字 |
| `border` | #E4DCD6 | #39434F | 分割线 |
| `blue-soft` | #E4EBF0 | #2C3B4B | 蓝色卡片 |
| `blue-mid` | #BCCFDC | #A7BFD3 | 插画、进度条 |
| `blue-accent` | #708DA4 | #A7BFD3 | 装饰、状态 |
| `blue-ink` | #526B80 | #B8CBDC | 标题、交互文字 |
| `pink-soft` | #F2E2E1 | #40313D | 粉色卡片 |
| `pink-mid` | #DDBDC1 | #D2ADB9 | 插画、边框 |
| `pink-accent` | #B38490 | #D2ADB9 | 装饰、状态 |
| `pink-ink` | #936B77 | #E1BCC7 | 粉色标题 |
| `action-blue` | #435D70 | #B8CBDC | 主按钮背景 |
| `action-pink` | #805660 | #D2ADB9 | 开启按钮背景 |

Light 按钮文字使用白色；Dark 浅色按钮使用深色文字。最终须逐对验证 WCAG AA 对比度（普通文字 4.5:1，大文字 3:1），不合格时加深文字或调整背景；浅色强调色不得直接用作小号正文。错误、成功、焦点使用语义色并配合文字/图标，不能仅靠颜色区分。

状态：Draft 暖纸白；Grace 柔和灰粉；Sealed 雾霾蓝；Ready 玫瑰粉；Opened 温暖浅粉/纸白。状态文字始终可见。

时间色彩变化：正常公开日期的胶囊可用封装至开启的归一化时间进度，将蓝色封面缓慢插值为粉色；Quiet、Forgotten、随机日期隐藏模式禁用此效果，以免间接暴露倒计时。首页装饰插画可随当地晨/午/昏/夜改变，但不改变主界面主题或实际时间逻辑。新账户默认启用两个效果，可在 Preferences 关闭。

### 8.2 Typography

主方案：**Cormorant Garamond + Inter + Lora + Noto Serif SC + Noto Sans SC**。字体以角色分工，不在每一个元素上混搭。

| Role | English | 中文 | 建议 |
|---|---|---|---|
| Brand / display | Cormorant Garamond | Noto Serif SC（思源宋体风格） | 500–600；品牌可用 Italic；32–48px |
| Page / capsule headings | Cormorant Garamond | Noto Serif SC | 600；24–32px，短标题优先 |
| UI / controls / navigation | Inter | Noto Sans SC（思源黑体风格） | 400–600；14–16px |
| Letter / reading | Lora | Noto Serif SC | 400；17–19px；行高 1.75–1.9 |
| Dates / serial numbers | Inter | Noto Sans SC | 12–14px；tabular nums |
| Optional handwriting | Caveat | LXGW WenKai（霞鹜文楷） | 仅签名、少量装饰或用户主动选择；不用于功能文本 |

备选方案：EB Garamond（更古典的品牌与标题）、Instrument Serif（更轻盈的展示标题，不用于小字）、Newsreader（更具出版物气质的阅读正文）、Source Serif 4（稳健的长文阅读）、DM Sans（柔和现代 UI）、Source Han Serif / Source Han Sans（中日韩字形覆盖方案）。不同时加载所有备选字体。

中文字体不是英文衬线字体的模拟加粗或斜体；中文正文保持自然字形，避免强制斜体与过度字距。中英混排按文字角色选择 fallback。正文最大宽度约 680–760px，移动端保证至少 16px 正文与合适行高。

```css
:root {
  --font-display: 'Cormorant Garamond', 'Noto Serif SC', 'Songti SC', serif;
  --font-ui: 'Inter', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  --font-letter: 'Lora', 'Noto Serif SC', 'Songti SC', serif;
  --font-handwriting: 'Caveat', 'LXGW WenKai', cursive;
}
.metadata { font-variant-numeric: tabular-nums; }
```

优先自托管授权允许的 WOFF2 与许可证文件；按需加载字重和中日韩子集，`font-display: swap`，提供系统字体回退。不要依赖 Google Fonts 在线连接才能正常显示，也不要将付费字体未经许可打包。可在阅读设置中提供 Serif / Sans / Handwriting（可选），默认不加载手写字体。字体来源见文末。

### 8.3 Layout and accessibility

- 使用 4/8px 间距体系、细边框、克制的 6–12px 圆角；留白而非装饰建立层次。
- 桌面侧栏约 220–248px；正文居中；档案采用自适应网格/列表。移动端单列，按钮触控区域建议 ≥44px。
- 主题支持 System / Light / Dark。Preferences 选项变更后自动保存。页面装饰随时间变化不应影响主题选择。
- 所有交互有键盘焦点、语义标签、可读的错误提示；图标按钮提供 accessible name；支持 Escape 关闭弹层、焦点恢复、reduced motion。
- 响应式布局兼容 Safari/Chrome/Firefox；PWA 可安装，但 service worker 仅缓存静态应用资源，禁止缓存私密胶囊响应与附件。

## 9. Interface language

**所有标题、按钮、导航、引导语、占位符、提示和系统通知均使用简洁自然的英文。** 用户写入的正文、标题、标签和文件名保持原语言。不需要中文 UI 翻译，不必为每个标题配一行副标题、小字说明或文学化 slogan。

- 默认只显示标题和必要操作。不要堆叠 eyebrow、标题、副标题、说明、引语五层信息。
- 仅在空状态、首次使用、重要不可逆操作、权限限制、错误或确实容易误解的设置中添加简短解释。
- 品牌 tagline 可用于登录页或少量关键场景，不在每张卡片重复；诗意文字主要用于封装成功、首次开启及必要的空状态。
- 按钮用短动词，状态用明确名词/短语；日期与编号不加无用装饰。

| Context | Preferred copy |
|---|---|
| Brand | Dear Someday |
| Tagline (optional) | Until today becomes a memory. |
| Create | New capsule |
| Capsule title placeholder | Dear Diary, |
| Save state | Saving… / Saved / Offline / Save failed |
| Seal | Seal away |
| Seal confirmation | You can edit this capsule until [date]. |
| Seal success | See you someday. |
| Withdraw | Withdraw |
| End grace | Seal now |
| State | Draft / Grace period / Sealed / Ready to open / Opened |
| Arrival moment | Your someday is here. |
| Open | Break the seal |
| Reply | Reply to yesterday |
| New linked capsule | Write to tomorrow |
| Reference menu | Insert reference / Quote / Embed |
| Backlinks | Echoes |
| Hidden management | Hidden capsules |
| Empty archive | Every someday begins with a today. |
| Search | Search capsules |
| No matches | No capsules found. |
| Locked | This capsule is sealed until [date]. |
| Hidden date | The opening date is a surprise. |
| Deleted source | No longer in the archive |
| Deletion | Delete / Restore / Delete forever |
| Auth | Sign in / Sign up / Forgot password? / Sign out |

## 10. Technical architecture

建议 React + TypeScript + Vite、Tiptap、Supabase Auth/PostgreSQL/Storage、SQL RPC / Edge Functions；UI 可用 CSS variables 与 Tailwind（非强制）。前端部署可选 Vercel 或 GitHub Pages（后者须配置 SPA 路由与 base path）；后端由 Supabase 托管。不要从前端实现时间锁，也不要把 service-role key 放入浏览器。无需模型 API。

### 10.1 Authentication

邮箱注册、验证、邮箱密码登录、退出、忘记/重置密码、密码更改、会话恢复。使用 Supabase Auth，不自行存储密码。注册时确定登录邮箱，账户设置中仅供查看，数据库拒绝新的邮箱变更请求及此前已发出的变更链接。更改密码由 Supabase 校验当前密码，界面要求输入两次新密码。登录页及更改密码弹窗均可进入邮件重设流程；已登录时发送到当前账户邮箱，验证链接后设置新密码并重新登录。

显示名称和头像由应用单独保存。头像以缩略图形式保存在私有资料中，仅账户本人可以读取。配置允许的 redirect URLs、生产 SMTP、限流及错误处理。邮件服务与 Auth 密钥通过服务端环境变量管理。账户之间默认完全隔离。登录后跨设备同步；退出清除私密缓存、编辑器状态和 object URLs。

### 10.2 Data model (logical)

| Table | Important fields |
|---|---|
| profiles | id, timezone, theme, notification/preferences |
| capsule_counters | user_id, next_serial |
| capsules | id, user_id, serial_number, public_title, collection_id, appearance, visibility, favorite, created_at, first_sealed_at, grace_until, opened_at, deleted_at, version, lifecycle flags |
| capsule_schedule | capsule_id, user_id, unlock_at, schedule_type, public_range, original_timezone, original_local_datetime |
| capsule_contents | capsule_id, user_id, private_title, rich_text_json, searchable_text, moment_snapshot |
| attachments | id, user_id, owner_type, owner_id, object_path, filename, mime_type, size, checksum, upload_state |
| collections | id, user_id, name, color, icon |
| tags / capsule_tags | owner-scoped tag definitions and relations |
| capsule_replies | id, user_id, capsule_id, reply_number, body_json, created_at, updated_at, deleted_at |
| capsule_links | id, user_id, source capsule/reply ID, target capsule/reply ID, relation_type |
| capsule_quotes | id, user_id, source owner ID, target ID/serial snapshot, quotation snapshot, editor_node_id |
| threads / thread_members | user_id, thread ID, capsule ID, ordering |
| notification_jobs | user_id, capsule_id, delivery type, due_at, sent_at, retry state, idempotency key |

逻辑模型可调整；所有关系须保证 owner 一致，通过 FK/复合约束或受控事务实现。随机开启时间存储在单独的受保护 schedule 表，不允许客户端直接读取。内部正文、搜索文本、附件元数据、引用与快照独立于公开元数据。删除来源后应保留 tombstone 或来源编号快照，不错误级联删除引用者正文。草稿更新与关系索引更新应事务一致；使用版本号避免覆盖。

### 10.3 Authorization and time lock

- 对所有暴露表启用 RLS，最小权限；禁止客户端通过通用 UPDATE 修改 lifecycle、owner、编号、开启时间等受保护字段。敏感读写通过受控 RPC/Edge Function 或经过审核的 RLS/view；检查 SECURITY DEFINER 的 search_path、执行权限与身份验证。
- 权威时间取数据库/服务端，不信任客户端状态、设备时间或客户端传入的用户 ID。
- 内容读取仅在当前用户拥有胶囊、未删除且 Draft/有效 Grace/Opened 时允许；Ready 需先调用 open。写入仅在有效 Draft/Grace 或独立回复权限下允许。服务器必须处理撤回草稿的截止逻辑，即使定时任务未运行。
- 数据列表只返回最小必要字段。随机日期、隐藏标题、正文、引用、全文索引、附件文件名均不能通过直接查询、搜索、排序、聚合、反链或图谱泄露。
- 文件存入 private bucket；上传、下载、列表权限均检查所属资源与状态。对象路径用不透露标题的随机 ID。优先经鉴权下载或受控代理；若使用短期 signed URL，必须保证不会跨越已知锁定时间，并考虑签名链接在有效期内不会重新检查权限。Grace 即时结束或删除要求更强控制时，不能依赖已签发 URL 的即时撤销。禁止公开 bucket。
- 封存及退出时清理前端数据缓存、object URL、编辑器历史、本地草稿、已下载预览引用；私密响应 `Cache-Control: no-store`，不要写入日志、分析服务或错误报告。无法撤回用户已下载、截图或自行保存的数据。
- 服务端必须原子处理 seal/open/restore/withdraw；校验文件全部上传完成后再封装；并发请求幂等。状态可按时间推导，不依赖 cron 准点运行；后台任务用于通知、清理与备份。

这是服务器端强制时间锁，不是密码学绝对时间锁或端到端加密。数据库管理员、服务端特权账户及拥有部署权限的用户理论上可提前读取。UI 与安全说明不得声称完全无法破解或平台无法读取。若将来需要独立密钥托管/密码学时间锁，应另行威胁建模。

### 10.4 Email reminders

可按胶囊开启/关闭邮件提醒。新账户默认允许在已启用提醒的 Normal、Quiet 胶囊到期邮件正文里显示公开标题，可在 Preferences 关闭。邮件使用通用主题，私密标题和胶囊正文留在应用内。隐藏模式仅到期后通知。邮件文案可用 `Your someday is here.`，CTA `Break the seal` 或 `Open Dear Someday`，链接需正常认证，不能直接绕过权限。定时任务查找 Ready 胶囊、使用唯一幂等键避免重复发送、记录失败并有限重试。用户可关闭全局提醒；生产 SMTP 与邮件发送服务分别配置，避免凭证泄露。发送失败不影响开启资格。

### 10.5 Retention, backup and portability

- 普通用户导出：可读草稿/有效 Grace/已开启正文、回复及原始附件，其他胶囊仅导出允许公开的元数据；注明此导出不是完整灾难恢复备份。
- 完整灾难恢复：独立备份 PostgreSQL 数据及 Storage 对象、关系、编号计数器和必要配置；访问权限仅授予受信任的维护角色。数据库备份不包含 Storage 原始对象。备份须加密、异地保留、定期验证恢复；维护者可访问备份的事实应明确说明。
- 导出格式采用版本化 JSON manifest + Markdown/原始附件 ZIP（可读导出）；完整恢复保留时间、UUID/编号映射、关系、校验和与删除状态。导入必须验证 schema、owner、附件大小及路径、重复编号，不能成为解锁或修改已封存胶囊的旁路。
- 最近删除默认 30 天；清理任务删除数据库与关联对象，容错重试。备份中的删除数据按披露的备份保留周期自然过期。账户删除需重新确认并说明不可逆影响。
- 不依赖免费托管方案永久可用；配置独立备份、监控容量和服务到期/暂停风险。面向多年使用保留可迁移的数据结构。

## 11. Implementation roadmap

按阶段构建，但不要遗漏后续功能的数据结构。每阶段先完成可运行的纵向流程再优化外观。

1. Foundation：项目、数据库 migrations、Auth、RLS、账户隔离、主题 token、基本导航。
2. Core：编辑器、草稿保存、图片/附件、封装、缓冲期、开启、编号、服务端时间锁、删除恢复。
3. Archive：类别/标签、搜索筛选、Timeline、四种可见性、随机开启、日期预设、普通导出。
4. Correspondence：即时回复、延时回复、编号引用、引文、嵌入卡片、Echoes、Threads。
5. Experience：粉蓝视觉、阅读页、开启动画、封装外观、快照、邮件提醒、响应式与 PWA。
6. Longevity & extensions：完整备份/恢复演练、Constellations、Time Horizon、On This Day、随机重读、晨昏氛围、颜色随时间变化。

安全、附件和备份的基本机制应在存入真实数据前可用；第六阶段是进一步完善，而不是把安全延后。未实现功能不要显示无效按钮或假数据。

## 12. Acceptance criteria

- 两个独立账户无法通过 UUID、编号、RPC、Storage URL、搜索或关联查询访问对方数据。
- 修改客户端时间、直接请求 API、修改请求参数、刷新或切换设备均无法提前开启。
- 测试 grace 截止前后、提前封存、撤回、短于24h的开启日期、同时封装、重复开启、时区与 DST 边界。
- 测试随机日期不出现在网络响应、排序、进度条、搜索、导出或通知中；Forgotten 不泄露统计与关联；Ready 不提前返回正文。
- 删除与恢复不改变编号和原始时间；永久删除不回收编号；来源删除不破坏已保存的引文。
- 处理上传失败、网络中断、草稿版本冲突、过期会话、重复邮件任务、恢复过程中的文件缺失。
- 封存/退出后检查浏览器缓存、service worker、存储及旧附件链接；验证私密响应不会被公开缓存。
- 测试中英文混排、长标题、超长附件名、键盘导航、缩小窗口、移动端 Safari、明暗主题、文字对比度、减少动画。
- 验证导出不泄露封存数据，并实际从独立备份恢复数据库和原始附件；校验记录数、关系和文件 checksum。
- 界面不得出现无必要的副标题、冗长引导语、占位假统计或非英文系统文案。

## 13. Design decisions and open points

已明确：Dear Someday 品牌、Dear Diary 占位、粉蓝组合、简洁英文 UI、核心胶囊管理、邮箱账户、开启后回复与编号引用。其余来自此前设计提案，作为实现默认建议而非不可变要求。

本文进一步选择了：30 天最近删除、手动开启、单主类别+多标签、随机日期按服务器固定、撤回不延长缓冲上限、未填写时刻默认当地午夜、引用快照静态保留、普通导出与灾难恢复分离。尤其是撤回草稿的截止行为属于为解决时间锁冲突而新增的规则，编码前可调整。附件配额、邮件供应商/成本、备份周期、最终部署域名、是否开放注册仍需根据真实使用场景配置；不要硬编码服务额度。本文尚未验证具体 SQL/RLS 策略、性能或视觉实现。

## 14. References

- Supabase Auth: https://supabase.com/docs/guides/auth
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Storage access control: https://supabase.com/docs/guides/storage/security/access-control
- Storage downloads: https://supabase.com/docs/guides/storage/serving/downloads
- Database backups: https://supabase.com/docs/guides/platform/backups
- Tiptap: https://tiptap.dev/docs
- Font specimens: https://fonts.google.com/ (search Cormorant Garamond, Inter, Lora, Noto Serif SC, Noto Sans SC, Caveat, EB Garamond, Instrument Serif, Newsreader, Source Serif 4, DM Sans)
- LXGW WenKai: https://github.com/lxgw/LxgwWenKai
- WCAG: https://www.w3.org/WAI/standards-guidelines/wcag/

*Some things can only be built by time.*
