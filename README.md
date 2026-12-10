# SLAI 考勤小组件

在电脑 Chrome、独立安卓应用或 iPhone Safari 面板中查看今日在校时间、6 小时目标、当月日历及进出时段。学生自制的非官方工具，结果以学校系统为准；MIT 开源，运行时不使用 AI。

<img src="docs/demo.png" alt="桌面浅色界面，记录均为虚构" width="320"> <img src="docs/demo-dark.png" alt="桌面深色界面，记录均为虚构" width="320">

## 下载

| 平台 | 安装包 | 刷新方式 |
| --- | --- | --- |
| 电脑 Chrome | [扩展 ZIP v1.6.2](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.6.2/slai-attendance-widget-v1.6.2.zip) | 每 30 分钟同步，也可手动刷新 |
| Android | [安装 APK v1.5.1](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.5.1/slai-attendance-android-v1.5.1.apk) | 仅手动刷新 |
| iPhone / iPad Safari | [安装 ZIP v1.5.1](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.5.1/slai-attendance-safari-v1.5.1.zip) | 通过 Userscripts 使用，仅手动刷新 |

[Chrome v1.6.2 发布页与校验文件](https://github.com/TianQijia/slai-attendance-widget/releases/tag/v1.6.2) · [手机安装包与校验文件](https://github.com/TianQijia/slai-attendance-widget/releases/tag/v1.5.1) · [更新记录](CHANGELOG.md)

## Chrome v1.6.2 · 2026-12-10

修复学校历史页已经覆盖当天却报 `SWIPE_FILTERED` 的问题。小组件优先进入“出勤记录 → 学生进出历史记录”，尽量切到每页 90 条，读完页面范围内的全部记录，核对总数后在本机筛选。展开小窗底部的“查看时段与统计说明”，可以看到最近一次完整读取的日期范围、页数和条数。

北京时间 05:00 起只需覆盖当天，凌晨 05:00 前需要同时覆盖昨天和今天。日期不够、筛选含义不明或翻页期间范围变化时，保留上次完整结果并说明原因。此版本仅发布电脑扩展，手机版仍提供 v1.5.1。

## iPhone / iPad Safari 面板

下载 [Safari v1.5.1 安装 ZIP](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.5.1/slai-attendance-safari-v1.5.1.zip)，或单独下载 [Userscript 脚本](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.5.1/slai-attendance-safari.user.js)。

安装免费的 Userscripts，将构建产物 `slai-attendance-safari.user.js` 放入脚本目录并允许两个学校站点，然后用 Safari 普通标签页打开学校首页。**登录前，必须为学生系统 `stu.slai.edu.cn` 和登录站点 `sts.slai.edu.cn` 分别选择“页面菜单 → 更多（…）→ 请求桌面网站”**。完成学校登录后点“返回考勤并刷新”。无需 Apple 开发者会员或每周续签。[完整安装说明与已知限制](docs/ios.md)

不用时关闭 Userscripts 中的“SLAI 考勤 · Safari 手动版”，再刷新学校网页或关闭旧标签页即可停用；学校登录、桌面网站设置和本机考勤缓存会保留。[停用与恢复步骤](docs/ios.md#停用与恢复)

## 安装电脑扩展

首次安装请下载 [Chrome v1.6.2 扩展 ZIP](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.6.2/slai-attendance-widget-v1.6.2.zip)。

1. 解压扩展 ZIP 到长期保留的文件夹。
2. 在 Chrome 打开 `chrome://extensions`，启用“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择直接包含 `manifest.json` 的文件夹。
4. 在小窗点击“去登录”，使用自己的学校账号登录。已登录时可直接读取。

关闭小窗后，点击工具栏扩展图标可重新打开。小窗跟随系统明暗主题，月记录可切换日历／列表，点击日期查看详情。

### 更新已安装的扩展

**保留 Chrome 最初加载的文件夹和扩展实例。** 即使目录名带旧版本号，也可以继续使用。不要卸载，卸载会删除扩展缓存。

1. 把新版 ZIP 的内容覆盖到原文件夹，确保 `manifest.json` 仍在这一层。保持开发者模式开启。
2. 从 1.6.0 或更早版本升级时，到扩展管理页点一次该扩展的圆形箭头“重新加载”。
3. 从 1.6.1 起，扩展每 5 分钟检查本机安装目录的版本，空闲时自动重载更高版本。点击工具栏图标也会检查。浏览器休眠或正在读取时可能延后。
4. 从 1.6.2 起，后台升级只重新连接已有的小窗，不会把它切到前台。小窗恢复可见时会重新读取本机缓存。

这个检查只读本机文件，不会从 GitHub 自动下载。新版文件仍需由维护者部署或由使用者覆盖。无需重复选择“加载已解压的扩展程序”，也无需清除缓存。

### 从源码更新本机

完成下方开发环境准备后，首次执行 `npm run update:local -- "Chrome 当前加载的已解压目录"`。以后在更新源码和版本号后执行 `npm run update:local` 即可。命令会测试、审计、构建、验证最终 ZIP，再把运行文件写入原目录，最后替换版本清单。目标路径只保存在被 Git 忽略的 `local-data/chrome-extension-path.txt`。请把目标设为独立的安装目录，避免覆盖源码。

## 安装安卓 APK

下载 [安卓 v1.5.1 APK](https://github.com/TianQijia/slai-attendance-widget/releases/download/v1.5.1/slai-attendance-android-v1.5.1.apk)，或查看[发布说明与校验文件](https://github.com/TianQijia/slai-attendance-widget/releases/tag/v1.5.1)。已安装同签名版本可直接覆盖升级。

1. 将 APK 传到自己的手机，打开并按系统提示允许该来源安装。
2. 打开“SLAI 考勤”，点击“去登录”。在内置学校页面使用自己的账号完成登录；页面默认显示完整桌面宽度，可双指缩放或用顶部“缩小／放大”按钮调整。
3. 点击“返回考勤”会回到面板并刷新一次；平时也可点右上角刷新。打开应用、回到前台或仅完成登录不会自行采集。
4. 登录失效时按提示重新登录，再手动刷新。账号设置中的“退出学校账号”会清除手机内的学校会话和考勤缓存。

支持 Android 8.0 及以上，需要可用且较新的 Android System WebView / Chrome。APK 使用手机自己的 WebView 会话；登录页和采集页使用相同的桌面 User-Agent，并在浏览器支持时设置对应桌面 Client Hints。不会导入、导出电脑 Cookie，也不会向电脑请求考勤数据。

安卓采集时请保持应用在前台。离开前台会中断本次采集并保留上次完整结果；下次需要手动刷新。完整数据超过 35 分钟后暂停估算，不把旧缓存显示成实时在校状态。学校实际登录、证书和页面行为由学校控制；错误说明只报告可观测原因。

## 统计规则

- 固定北京时间，考勤日为 **05:00（含）至次日 05:00（不含）**；凌晨仍属于前一天。
- 工作日目标为 6 小时；历史时长和工作日分类采用学校汇总。缺失日期标为待同步，未来日期不误标为零时长。
- 今日只使用完整学校道闸明细；名称中包含“闸机”的校园记录会参与统计，包含“宿舍”的记录仍会忽略。连续进门取最晚一次，连续出门取最早一次，再累计有效闭合区间。
- **跨越 05:00 的整段不计入任一天，恰好 05:00 出校也作废。** 未闭合区间仅临时估算，到切日停止。
- 明细优先从学校“学生进出历史记录”入口读取近期历史并完整翻页，在本机只保留当前 05:00 考勤日的记录；不根据一页全是宿舍或旧记录就提前停止。尽量使用 90 条／页；页大小切换后等待新表格，不把旧 10 行当成 90 行。
- 未发现历史入口时，兼容旧的自然日查询，凌晨串行读取前一天与当天。跨午夜重新读取所需范围，跨 05:00 不结算为新日成功。翻页／页大小切换／重复查询间隔 1.5 秒，所有明细查询共用 50 次请求上限，历史太多时也会明确失败并保留可靠快照。
- 分页失败、总数变化、登录失效或切日竞态都不会把部分明细写成完整成功。已读到的学校历史汇总仍可展示；今日冻结可靠快照或显示暂无可靠数据。
- 绿点表示达到 6 小时（含节假日）；黄点仅标注未达标工作日。缺失、未来和未达标节假日不标点。

## 报错与缓存

排错卡片显示直接原因、失败阶段、稳定代码及建议操作。展开可查看查询日期、页面日期、表格状态、页码、条数、等待上限等现场信息；“复制排错信息”只复制脱敏诊断，自动复制受限时可手动复制。

Chrome 缓存由 `chrome.storage.local` 管理；Android 缓存位于应用私有目录；Safari 脚本缓存由 Userscripts 管理。覆盖升级不会把安装文件和用户缓存混在一起。账号、Cookie、会话 URL、原始学校页面和原始异常不进入应用诊断或发布包。[隐私说明](PRIVACY.md)

## 旧版 companion（已停用）

当前版本不再提供局域网服务、配对入口或 companion 安装包。GitHub 的旧 Release 及附件保持原样，可用于查阅或继续运行完整的旧版本组合。

- [完整保留的 v1.3.0 README](docs/legacy-v1.3.0-README.md)
- [旧版手机查看、排错、停止与卸载说明](docs/mobile.md)
- [旧版隐私说明](docs/legacy-v1.3.0-PRIVACY.md)
- [v1.3.0 Release](https://github.com/TianQijia/slai-attendance-widget/releases/tag/v1.3.0)

若电脑还在运行旧服务，可按旧版说明停止并取消自动启动。升级扩展会清理已停用的配对设置；项目不会自动删除电脑上的旧服务数据或修改旧 Release。

## 开发与验证

需要 Node.js 22+。所有自动化测试均使用虚构学校页面，不读取真实账号。

```sh
npm ci
npx playwright install chromium webkit
npm test
npm run audit:release
npm run build
npm run test:install
```

可设置 `CHROMIUM_EXECUTABLE_PATH` 指向兼容的 Chrome 测试浏览器。最终 ZIP 安装测试在临时配置中验证隔离脚本、空明细、三页 23 条、每页 90 条的 93 条记录、日期覆盖、CSP 日志、诊断复制和失败恢复。测试还会在临时目录模拟下一版本，验证 Chrome 自动重载、扩展 ID 不变、登录暂停状态和完整快照保留。

安卓需要 JDK 17+、Android SDK 平台 35、Build Tools 35.0.0，并配置 `ANDROID_HOME`。Gradle Wrapper 固定版本和 SHA-256。

```sh
npm run build:android
# 启动隔离的 Android 模拟器后运行 release APK 仪器测试
npm run test:android
```

安卓构建同时编译 release APK、测试 APK 并运行 Lint。签名密钥首次在本机 `local-data/android-signing` 生成，目录已忽略；请私下备份，用于以后覆盖升级，不能提交到仓库或放入分发包。`npm run test:android` 使用相同签名的 release 构建；仪器测试的虚构页面只打入测试 APK。

`npm run build:ios` 单独构建 Safari 脚本及安装 ZIP；`npm run test:ios` 在 Chromium 和 WebKit 上运行虚构学校页面流程，`npm run test:install` 还会验证最终 Safari ZIP。此验证不能替代 iPhone 上真实学校登录与会话保留试用。

`release-files.json` 明确列出源码、扩展 ZIP、Android 网页资源和 Safari 输入／ZIP 内容；手机界面与采集器在构建时从共享源码生成，不复制维护计时逻辑。`npm run preview` 提供仅含虚构数据的桌面预览。

## 许可

代码采用 [MIT](LICENSE)。校徽权利归原权利人，来源及单独许可见 [NOTICE](extension/icons/NOTICE.md)，不代表学校授权或背书。反馈时请勿附带账号、Cookie、会话链接或真实考勤截图。
