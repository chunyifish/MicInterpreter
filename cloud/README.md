# 麥克風即時翻譯 · 雲端版

兩份 HTML 教學都附有實際介面截圖，點圖可放大。請將 `guide-images` 資料夾與教學檔放在一起，才能離線看圖。圖中的檔名和 QR Code 僅供示範。

線上可直接看圖教學：[01 自己的電腦換機](01_自己的電腦換機.md) · [02 其他老師首次安裝（16 張圖解）](02_其他老師首次安裝.md)。離線使用時請用瀏覽器開啟壓縮包內的 `01_自己的電腦換機.html` 或 `02_其他老師首次安裝.html`（若單獨下載 HTML 檔且有連網，圖片亦會自動從 GitHub 補載）。分享程式時只交付乾淨的程式資料夾，勿附上自己的移轉檔或金鑰。

請整包保留，開啟 MicInterpreterCloud.exe。本機版仍在 Windows-x64。兩版的 Gemini 金鑰及設定分開。

- **首次建立教室（免裝 Node.js、免開 PowerShell）**：打開 `MicInterpreterCloud.exe` 後，點右側最下方「首次使用？一鍵建立我的雲端教室」，依精靈產生一次性 Cloudflare API Token（用完即丟，不會保存）並自訂一組 8 字元以上的教師密碼，約 5 秒即可自動部署完成並填入教室網址。
- **換到別台電腦**：打開 `MicInterpreterCloud.exe`，直接在右側輸入「教室網址」與「教師密碼」即可開課（個人電腦可勾選「記住教室設定」以目前 Windows 帳戶加密保存；公用電腦不勾選即可僅供本次使用），不必再匯出／匯入 `.micteacher`。

先在右側確認教室網址與教師密碼，再按「開啟手機口譯」，學生掃碼選語言，戴耳機按「開始收聽」。每次開課產生新的私人連結，僅分享給當堂學生。關閉手機口譯、結束課程或另開新教室後舊連結失效。教師短暫斷線會嘗試沿用原房間，學生斷線請按「重新連線」。如學校封鎖 workers.dev 或 WebSocket，請改用手機熱點。

只在教師電腦設定 Gemini。原始收音送往 Gemini，雲端教室只即時轉送譯文、譯音與必要狀態，不把課堂內容寫入資料庫。不同語言可能增加 Gemini 用量。Cloudflare 免費額度受帳戶總用量影響。

## 部署與移機

每位老師的手機口譯要部署在自己的 Cloudflare 帳戶，使用 Workers 和 SQLite 型 Durable Object，應用程式不使用持久儲存。首頁沒有當堂收聽權限，請使用程式產生的完整 QR Code。每份部署限一間教室，第二個教師端開課會結束前一間教室。

### 換到另一台 Windows 電腦

**方式一（最方便，推薦）：直接在介面登入**
1. 將乾淨的 `Windows-x64-cloud` 資料夾帶到新電腦，開啟 `MicInterpreterCloud.exe`。
2. 在右側「雲端手機口譯」直接輸入你的 **教室網址**（例如 `https://mic-interpreter-cloud.xxx.workers.dev`）與 **教師密碼**（即部署時設定的 `HOST_KEY`，8 字元以上英數或符號，不可含空白；若原本是 64 碼隨機金鑰，也可執行一次 `npx wrangler secret put HOST_KEY` 改成好記的密碼）。
3. 若是自己的電腦，勾選「記住教室設定」，連線成功後會以目前 Windows 帳戶透過 DPAPI 加密保存，下次密碼留空即可直接開課；若是公用教室電腦，**不要勾選**，關閉程式就自動清除。

**方式二（選用）：透過 `.micteacher` 加密檔移轉**
若原本已用舊流程建立 64 碼隨機金鑰且不想手動複製，仍可沿用 `匯出教師憑證.bat` / `匯入教師憑證.bat`（程式會自動讀取原本匯入的 `%LOCALAPPDATA%\MicInterpreterCloud\teacher.dpapi`）：
1. 在原電腦雙擊「匯出教師憑證.bat」，選擇程式資料夾以外的新檔名，輸入兩次相同的移轉密碼（至少 12 個字元）。請使用獨立長密碼，忘記密碼可回原電腦重新匯出。
2. 將整個 Windows-x64-cloud 資料夾和加密的 .micteacher 檔移到新電腦。密碼請分開保存。勿把移轉檔放入公開發行包。
3. 在新電腦雙擊「匯入教師憑證.bat」，選取移轉檔並輸入密碼。已有相同憑證時會保留原檔。已有不同憑證時，只有輸入大寫 YES 才會備份並替換。
4. 確認原電腦已關閉手機口譯。開啟 MicInterpreterCloud.exe，按「開啟手機口譯」並掃碼驗證。確認後可刪除不再需要的移轉檔。翻譯前請另外輸入 Gemini 金鑰。

移轉工具在本機執行，僅匯出教室網址和教師金鑰，使用 scrypt 和 AES-256-GCM 加密。匯入時由目前 Windows 帳戶透過 DPAPI 重新加密，儲存於 %LOCALAPPDATA%\MicInterpreterCloud\teacher.dpapi。請勿直接複製這個檔案。匯入成功只代表完成本機設定，仍需開啟教室測試連線。

所有匯入裝置共用同一把 HOST_KEY，無法個別撤銷，請勿匯入公用電腦。若重設 HOST_KEY，所有教師端也要同步更新。不要在課堂中部署更新或執行線上測試。

## 專案開發

只更新移轉工具及說明時，在專案根目錄執行 node cloud/install-transfer.mjs。再以 Windows PowerShell 5.1 執行 cloud/test-transfer.ps1，用模擬資料驗證移轉。

在 Windows x64 使用 Node.js 24，先在專案根目錄執行 `npm install` 和 `node node_modules/electron/install.js`，再切換到 `cloud` 目錄，依序執行 `npm ci`、`npm run build`、`npm test`。打包時複製共用的 app 原始碼，僅在雲端副本替換手機模組，輸出至 `outputs/Windows-x64-cloud`。雲端版不需要 cloudflared.exe。

在 cloud 內執行 npx wrangler deploy --dry-run 檢查部署包。更新線上服務需在確認帳戶和時段後才執行 npx wrangler deploy。教師端和 Worker 的語言代碼順序需一致，二進位音訊首位元組以 languages.json 順序識別語言。線上 QR 測試從專案根目錄執行 node_modules\.bin\electron.cmd cloud/smoke.cjs，會實際建立及關閉教室。

2026-12-14 已驗證本機 100 個模擬連線收取同一筆 PCM，線上少量模擬端分流、教師斷線重連、QR 解碼、學生網頁選語與關課。尚未驗證實體手機、學校網路、Gemini、長時間多人語音負載及實際延遲。
