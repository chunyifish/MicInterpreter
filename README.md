# 麥克風即時翻譯

## 作者與使用說明

程式作者為李俊儀。歡迎用於教學。商業使用請先[聯絡李俊儀洽談](https://github.com/chunyifish)。

Windows 10/11 x64 個人使用原型。選擇麥克風及目標語言，就能在螢幕下方看該語言的浮動字幕。

## 下載與快速開始（Windows 10/11 x64 免安裝）

本專案提供兩種 Windows 免安裝版本，**都不需要安裝 Node.js、Git 或開啟終端機**，請依需求擇一下載：

| 版本 | 直接下載 ZIP | Release 頁面 | 解壓後開啟 | 適合對象與連線方式 |
| --- | --- | --- | --- | --- |
| **MicInterpreter 雲端版 v0.1.0（推薦）** | [下載雲端版 ZIP](https://github.com/chunyifish/MicInterpreter/releases/download/cloud-v0.1.0/MicInterpreter-Cloud-Windows-x64.zip) | [雲端版說明頁](https://github.com/chunyifish/MicInterpreter/releases/tag/cloud-v0.1.0) | `MicInterpreterCloud.exe` | **教室有線網路／穩定開課首選**。內建「一鍵建立雲端教室」精靈（免費 Cloudflare Workers + Durable Objects，WSS 443 秒開 QR Code），換電腦直接填教室網址與密碼即可 |
| **MicInterpreter 本機版 v0.1.0** | [下載本機版 ZIP](https://github.com/chunyifish/MicInterpreter/releases/download/v0.1.0/MicInterpreter-Windows-x64.zip) | [本機版說明頁](https://github.com/chunyifish/MicInterpreter/releases/tag/v0.1.0) | `MicInterpreter.exe` | **不想註冊 Cloudflare 時使用**。免部署，開箱即透過臨時通道（Cloudflare Quick Tunnel＋`localhost.run` 備援）產生 QR Code |

> **下載與安裝共通步驟**：下載對應 ZIP → 按右鍵選「**解壓縮全部**」（請保留所有子資料夾）→ 雙擊 `.exe` 執行。若 Windows SmartScreen 首次開啟跳出未簽章提示，點「**其他資訊 → 仍要執行**」即可。兩版皆需自備 [Google AI Studio Gemini API 金鑰](https://aistudio.google.com/api-keys)（使用翻譯可能產生費用）。

### 雲端版怎麼開始（首次約 2 分鐘，之後秒開）
1. 下載並解壓縮 [MicInterpreter-Cloud-Windows-x64.zip](https://github.com/chunyifish/MicInterpreter/releases/download/cloud-v0.1.0/MicInterpreter-Cloud-Windows-x64.zip)，打開 `MicInterpreterCloud.exe`。
2. **首次建立教室**：點右側最下方「**首次使用？一鍵建立我的雲端教室**」，依精靈開啟免費 Cloudflare 產生一次性 API Token、設定一組自訂教師密碼，按一鍵建立即可完成（免裝 Node.js、免開 PowerShell；線上圖解請看 [02 其他老師首次安裝（16 張圖解）](cloud/02_其他老師首次安裝.md)，離線版亦隨附於壓縮包內的 `02_其他老師首次安裝.html`）。只用電腦字幕時可略過 Cloudflare 設定。
3. **換到另一台電腦**：直接在新電腦打開 `MicInterpreterCloud.exe`，右側填入你的**教室網址**與**教師密碼**就能開課（線上圖解請看 [01 自己的電腦換機](cloud/01_自己的電腦換機.md)，離線版位於 `01_自己的電腦換機.html`）。請勿分享教師密碼、API Token 或 Gemini 金鑰。

[雲端版詳細說明](cloud/README.md) · [所有發行檔與 SHA-256 校驗值](https://github.com/chunyifish/MicInterpreter/releases)

## 操作圖卡

可下載[五張 PNG 操作圖卡](docs/usage-cards/)。涵蓋老師設定、開啟翻譯、分享手機連結、學生自選語言，以及停止與重連。圖中的 QR Code 為示意。

## MicInterpreter 本機版使用

1. 下載 [MicInterpreter-Windows-x64.zip](https://github.com/chunyifish/MicInterpreter/releases/download/v0.1.0/MicInterpreter-Windows-x64.zip)（或至 [MicInterpreter 本機版 v0.1.0](https://github.com/chunyifish/MicInterpreter/releases/tag/v0.1.0)），解壓縮全部後雙擊 `MicInterpreter` 資料夾中的 `MicInterpreter.exe`（若 Windows SmartScreen 顯示未簽章提示，點「其他資訊 → 仍要執行」即可）。
2. 輸入自己的 Gemini API 金鑰，選擇麥克風和目的語言。可在「課堂用語」填入人名、專有名詞與慣用譯法，提供 Gemini 翻譯參考。勾選「記住 Gemini 金鑰」並成功開始翻譯後，下次可將金鑰欄留空。取消勾選即可清除。
3. 按「開始翻譯」。連線後設定視窗會縮到工作列，說話時螢幕下方只顯示所選語言的譯文，最多兩行。新一段開始時會清除上一段，沒有新字幕時約三秒後收起。滑鼠可以操作字幕下方的視窗。
4. 設定與字幕右側選單都提供繁體中文、英文、日文、越南文、泰文五種選項，初始選擇是繁體中文。切換時字幕會短暫清空，麥克風保持收音，新的 Gemini 連線建立後會補送最近約兩秒的音訊。手機沿用同一條連結與學生自選的語言。教室電腦會保持靜音。
5. 講華語時可勾選「中英快速字幕」。收到該段辨識完成訊號後，若 Live 譯文尚未出現，電腦選繁中會顯示「暫稿」，選英文則會將文字送 Gemini 產生「暫譯」（可能增加 API 用量）。Live 譯文有優先權。手機顯示 Live 譯文和播放 Live 譯音。
6. 若要整理繁中字幕，可在開始翻譯前勾選「潤飾繁中字幕」。Windows 和手機先顯示 Live 原字幕，段落完成後再將文字送往 Gemini 潤飾，可能增加文字 API 用量。成功時更新該段文字，逾時或無可用結果時維持原字幕。手機耳機播放原本的 Live 譯音。

程式使用 Gemini 4 Live Translate，需連上網路。開始後，麥克風音訊會送至 Google 處理。若選擇記住金鑰，程式會用目前的 Windows 帳戶加密保存於本機。請勿將金鑰寫入專案或測試檔。

## 手機看字幕與收聽口譯

1. 可在開講前先按「開啟手機口譯」，等 QR Code 出現後再開始翻譯，學生可沿用同一條連結。翻譯中也可從工作列打開設定後開啟。
2. 顯示 QR Code 讓學生掃描，也可以複製臨時連結。學生掃碼後先在「字幕與口譯語言」選擇自己需要的語言，可選繁體中文、英文、日文、越南文或泰文。例如老師講華語，學生可以選「越南文 · Tiếng Việt」。字幕和譯音會一起切換。想聽譯音時按「開始收聽」，請戴上耳機並保持頁面開啟。頁面可回看目前語言最近 30 段字幕。
3. 手機連線中斷時，畫面保留已收到的字幕，可以按「重新連線」。
4. 按「關閉手機口譯」、停止翻譯或離開程式會關閉連結。

手機口譯優先透過 Cloudflare Quick Tunnel（搭配權威 DNS 預熱）轉送譯文和譯音；若遇 Cloudflare 429 限流或 DNS 較慢，會自動透過 Windows 內建 `ssh.exe` 切換至 `localhost.run` 備援通道。知道完整連結的人可觀看和收聽，因此請只提供給當堂學生。每次開啟會產生新連結。

同一語言共用一條 Gemini 串流。開始授課後，學生選擇老師以外的語言時會開啟該語言的串流，最後一位聽眾離開該語言時會停止。不同語言同時使用可能增加 API 用量，新語言第一次啟用時需等待連線。

## 開發

- `npm install` 後可執行 `npm start`。
- 若從原始碼啟動並使用手機字幕與口譯，請從 [Cloudflare 官方下載頁](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) 取得 Windows x64 版 `cloudflared.exe`，放在 `outputs/Windows-x64/resources/cloudflared.exe`。只使用 Windows 字幕時可省略。
- `npm test` 驗證串流協定。
- `npx electron test/smoke-electron.cjs` 預設以模擬麥克風、Gemini 和通道驗證桌面與手機操作。
- 發行包使用 Electron 43.2.0 Windows x64 執行環境，並以 `app/` 和 `package.json` 組成 `resources/app.asar`。執行 `npm run pack` 可在本機產出免安裝資料夾 `outputs/Windows-x64/` 與壓縮檔 `outputs/MicInterpreter-Windows-x64.zip`（含 `cloudflared.exe` 與 `.sha256` 校驗檔）；推送 `v*` tag 或手動執行 Release workflow 會自動發布至 GitHub Releases。
