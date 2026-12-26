// v1.13-073 / 綁定設備註記:綁LINE時註記雲端,別的環境檢測到註記不是自己→跳訊息並自動解綁。綁LINE安全網:首次綁定先查雲端——本機空→自動還原、兩邊有→讓使用者選、本機空永不上傳(修:LINE app 登入把 Safari 的備份蓋成空的)。
// v1.13-072 / LINE登入按鈕:已登入直接取userId;LINE內建瀏覽器非LIFF網址→導去liff.line.me(避免access.line.me 400)。
// v1.13-068 / UI改版(參考 impeccable):名片/穴道知識/備份/月曆/自約/流水記錄彈窗/LINE QR;穴道頁有本機快取+仍在解鎖期時先直接顯示,憑證改背景確認。
// settings.js — 設定頁相關元件(從 index.html 抽離,降低 index 體積)
// v1.13-022 / UI 改版:(1)客戶管理:拿掉「拒接名單」分頁(隱藏不刪,函式與區塊保留)、底線式2分頁、列表60px、標籤膠囊、編輯面板欄位放大;(2)設定首頁:改 iOS/LINE 風格分組清單(外觀/帳號與備份/首頁/資料與隱私),年份加減隱藏,LINE登入縮成一列,隱私說明收合,登出改紅字鈕。
// v1.13-021 / 建議列表載入中改骨架(MP.SkReveal)。
// v1.13-020 / 設定頁隱藏「老師專屬憑證/申請認證/領取金鑰」給沒有金鑰的新同事(HIDE_CERT_FOR_NEW=true,隱藏不刪);已領金鑰者仍顯示憑證卡以便展期。
// v1.13-019 / BackupSection新增「Email雲端備份」區塊(填Email→每日自動備份到雲端;儲存時立刻備份一次)。
// v1.13-018 / 配合common.js v1.13-025修正熱力圖晚班跨夜軸失真問題:ChartPage的heatView改讀personalChartStats新回傳的
// stats.hourOrder(已經處理好跨夜環狀排序的小時陣列)取代原本的stats.minHour/stats.maxHour,其餘渲染邏輯不變
// | 前: v1.13-017 / 圖表頁(ChartPage)個人資料分析重構:原本公司層級的班別比/性別比/上工人數/在線人數(loadStats讀
// stats.json的公司統計,跟個人記帳無關)整個移除,改成讀自己的流水(collectAllSlips)做個人分析,討論過程見DEV_NOTES §45:
// (1)分頁改成熱力圖/周幾趨勢/加訪趨勢三個(沿用原本的分頁切換UI樣式)(2)熱力圖=weekday×hour矩陣,顏色深淺代表單位數多寡,
// 時間軸只顯示資料實際出現的minHour~maxHour(動態,不同統計區間各自動態決定,不訂死一個全域範圍)(3)周幾趨勢=長條圖,
// 周一~周日個加總單位數(4)加訪趨勢=長條圖,統計單日流水數>=2筆的天數依2/3/4/5+分組,看每天加訪的頻率分布
// (5)區間切換(月/年/自訂範圍)討論後決定留後再做,目前先用「本年度」(settings.year)當單一統計區間(6)「本週是否該整週隱藏
// 不即時更新」這個提案討論後採用折衷方案:熱力圖/周幾趨勢/加訪趨勢這三個都是跨多週的加總比較,本週(可能還沒過完)的資料
// 排除在這些加總之外,避免還沒發生的日子被誤判成「比較少客人」,但本週目前的即時數字(common.js personalChartStats算出的
// curWeek)仍會用一行提示文字顯示出來,不會整個隱藏看不到。common.js新增personalChartStats函式負責這些統計運算
// | 前: v1.13-016 / 「我的自約」整合進index內:設定頁subTab='book'原本是一顆按鈕location.href跳去獨立的booking.html頁面
// (離開SPA狀態),底下還有一塊從沒做完的「同步店家預約資訊」框架(textarea+複製/貼上+灰字disabled的同步鈕,本來就是空殼)。
// 這次拿掉這兩塊,改成直接渲染app-core.js新增的<BookingSection code={settings.code} t={t}/>——自約的新增/列表/詳情/
// 編輯/確認/複製全部都在這裡用BottomSheet同一個畫面完成,不再跳頁;自約的老點資訊改接common.js的custdb(searchCustDB/
// upsertCust),跟流水共用同一份客戶資料,不再是booking.html自己那套獨立的getCustomers/upsertCustomer系統。
// 詳細設計跟取捨記在DEV_NOTES。booking.html檔案本身先不刪(隱藏不刪除),但已經沒有任何內部連結指向它了
// | 前: v1.13-015 / 【測試用】LINE登入成功當下立刻備份一次,不等每日自動備份:方便逐一請不同老師點「使用LINE登入」測試手機能不能
// 正常登入時,馬上就能在GAS的Backups工作表看到一筆新紀錄當佐證,不用等到隔天才知道這支手機有沒有成功——跟目前還在排查的
// 「LINE登入在部分裝置真實環境大量失敗」問題有關(見DEV_NOTES已知擱置事項),純粹是測試階段的輔助,之後正式穩定後這個
// 「登入當下就備份」的動作要不要繼續保留可以再討論 | 前: v1.13-014 / 拿掉獨立的「LINE登出/換帳號」按鈕,併入既有的「登出／切換帳號」:討論後確認這顆按鈕對一般使用者沒有真實用途——
// (1)LINE內建瀏覽器裡不可能切換成另一個LINE帳號(liff.login()只會靜默帶出裝置目前登入的那個帳號,不會跳出選擇畫面)
// (2)非LINE內建瀏覽器也沒有需要切換LINE帳號的情境 (3)唯一用得到的只有開發排查登入/登出畫面。UI上拿掉這顆按鈕(已綁定時
// 只顯示狀態文字,不再有登出連結),改成按既有的「登出／切換帳號」(換老師編號用)時,一併呼叫doLineLogout()清掉LINE綁定跟
// 自動備份旗標——換帳號本來就代表這台裝置接下來要給別人用,理當一起清掉前一位的LINE身份,不然新的人進來後舊綁定還留著,
// 容易搞混雲端備份對象。doLineLogout函式本身保留(隱藏不刪除) | 前: v1.13-013 / 修正bug:登出LINE後幾乎立刻被復原——根因是「備份」「設定」兩個首頁圖示其實導去同一個SettingsPage元件(只是
// 透過sessionStorage的__settingsSub帶不同subTab),所以每次從首頁點其中一個進來都是重新掛載這個元件;元件掛載時有一段
// 「嘗試靜默liff.init()偵測有沒有登入」的useEffect(本來是為了抓住剛從LINE登入頁導轉回來的情境),判斷式只看「本機目前沒存
// lineUserId」就會觸發,不管是不是真的剛登入導轉回來。登出動作本身只是清掉本機存的lineUserId,沒有真的讓LINE App跟這個
// LIFF頻道斷開授權關係——在LINE內建瀏覽器(WebView)裡,liff.logout()只會清掉SDK本機持有的token,下次liff.init()會在背景
// 靜默重新登入成功(不會跳出任何畫面),於是這段useEffect又把登入狀態寫回本機,等於登出形同虛設,過一會兒(下次隨便點進備份
// 或設定頁重新掛載)就被自動復原。修法:doLineLogout()時連同common.js新增的setLineLogoutFlag()一起設置「使用者主動登出」
// 旗標(存localStorage),掛載時的靜默偵測useEffect看到旗標存在就整個跳過不執行;旗標只有使用者自己按「使用LINE登入」按鈕
// (doLineLogin)時才會被clearLineLogoutFlag()解除,代表這次是真的要重新走登入流程(含登入成功後從LINE導轉回來那次) | 前: v1.13-012 / 雲端備份正式開放+備份頁UI簡化:(1)拿掉CLOUD_BACKUP_DISABLED/TEST_LINE_USER_ID/effLineUserId這些暫時性測試開關,2026-10-01已實測verify過GAS↔Sheets↔Drive這條路本身沒問題(見DEV_NOTES §31),真正的識別一律用登入拿到的真實lineUserId(2)雲端備份改成全自動:每日第一次打開App時(app-core.js的doDailyAutoCloudBackup),只要設定頁已登入LINE就會自動備份一次,不用使用者自己記得按(3)BackupSection的UI整個依是否登入LINE分岔:沒登入時只顯示手動匯出/匯入區塊;登入時雲端備份區塊拿掉手動備份/查詢/還原按鈕跟autoCloudBackup勾選,改成顯示靜態說明文字「本裝置已用LINE登入，每日第一次開啟App時會自動備份一次」(cloudAutoBackupActiveMsg翻譯key)。doCloudCheck/doCloudRestore函式本身保留(隱藏不刪除),只是沒有UI入口呼叫,方便之後如果要在別的地方(例如換新裝置時的還原流程)重新接上 | 前: v1.13-011 / 【暫時測試】雲端備份重新打開測試:CLOUD_BACKUP_DISABLED改回false,不再整個鎖住;新增TEST_LINE_USER_ID固定測試值,BackupSection內部改用effLineUserId=lineUserId||TEST_LINE_USER_ID,沒有真的用LINE登入時也能先測雲端備份/查詢/還原這幾個動作本身能不能正常跟GAS/Sheets溝通,跟LINE登入問題分開排查。UI在使用測試值時會顯示提示文字告知目前是測試帳號。排查完LINE登入問題、確認雲端備份穩定後,把TEST_LINE_USER_ID這行整個刪掉、effLineUserId改回直接等於lineUserId即可 | 前: v1.13-010 / 【修正遺失的修正】匯出JSON檔案改成優先用手機原生分享功能(Web Share API)觸發,不支援才fallback回傳統<a download>下載機制——LINE內建瀏覽器(WebView)對傳統下載機制支援不完整,點了常常沒反應,這是之前處理過但環境重置後遺失的修正,現在補回來 | 前: v1.13-009 / 【實測回饋】雲端備份暫時整個關閉:加CLOUD_BACKUP_DISABLED常數(=true),備份/查詢按鈕強制disabled、整個區塊灰階、提示文字改成「雲端備份暫停開放，測試穩定後會恢復」,不管有沒有登入LINE都一樣。LINE登入按鈕本身維持正常可用(方便之後排查各裝置登入失敗原因),只是雲端備份這個依賴LINE身份的功能先關閉。之後排查完問題,把常數改回false即可恢復,不用重寫UI邏輯。加cloudBackupPausedMsg翻譯key | 前: v1.13-008 / 3項修正:(1)LINE登入從BackupSection搬到SettingsPage層級,UI放在語系設定下方,BackupSection改成透過props接收lineUserId(不再自己管理登入狀態),雲端備份功能不受影響,只是登入入口換位置(2)設定頁的「狀態」開關(homeShowC)改成預設關閉,判斷式!==false改成===true(3)HIDE_COMPANY_FEATURES改從common.js匯入 | 前: v1.13-007 / 拿掉密碼鎖屏相關的兩處:(1)設定頁的「保護密碼」區塊(標題+關閉首頁密碼開關+自動上鎖時間下拉選單)整個拿掉,緊鄰的「首頁版面顯示」設定完全不受影響(2)穴道知識庫的憑證閘門拿掉「今天有沒有通過每日密碼解鎖」這層檢查——這層原本依賴首頁密碼閘門寫入的時間戳記,首頁閘門拿掉後這個時間戳記永遠不會被寫入,不處理會變成永遠打不開的死鎖。只保留跟密碼無關的憑證有效性檢查。HIDE_COMPANY_FEATURES改成從common.js匯入(不是app-core.js),避免因為index.html裡settings.js比app-core.js先載入而在跨檔案引用時發生ReferenceError | 前: v1.13-006 / 「匯入本地備份檔」從開場畫面搬到這裡的備份區塊,跟匯出功能湊成一對——不再只是新裝置啟動時的一次性機會,啟動完成後也能隨時匯入。doCloudBackup順便帶一份輕資料JSON(store/gender/shift/workStart/workEnd)給GAS存進索引,配合開場畫面LINE登入後的快速預填 | 前: v1.13-005 / 雲端備份區塊加暫時性除錯工具:doDebugEcho用跟doCloudBackup完全一樣的參數組合呼叫debugEcho(不做實際寫入),把GAS實際收到的內容原樣顯示出來,排查POST資料在傳輸過程有沒有遺失。排查完問題後這段UI應該移除 | 前: v1.13-004 / 雲端備份完整改用LINE userId當key(GAS的Backups表:gas-backup.gs.txt改成lineUserId欄位當唯一識別,code只當附加資訊):doCloudBackup/doCloudCheck/doCloudRestore開頭都先檢查有沒有lineUserId,沒有就擋下顯示提示訊息不呼叫GAS。雲端備份UI區塊未登入時整體降低透明度+按鈕disabled+標題下方顯示「請先用LINE登入」提示,自動備份checkbox也一併鎖住。加lineLoginRequiredMsg翻譯key | 前: v1.13-003 / 備份區塊加LINE登入功能:新增LINE登入按鈕跟doLineLogin(用新申請的INDEX_LIFF_ID呼叫liff.init()+liff.login()),取得的userId存本機(getMyLineUserId/setMyLineUserId,common.js新增)。元件掛載時如果本機還沒存userId,會嘗試跑一次liff.init()檢查isLoggedIn(),抓住剛從LINE登入頁導轉回來這個情境。已綁定時顯示狀態+登出/換帳號選項。這輪只做登入跟存userId,還沒接上雲端備份的開關邏輯(下一輪) | 前: v1.13-002 / 備份區塊加回JSON檔案匯出功能(v1.12-063時曾拿掉只留雲端備份,這次1.13版重新加回):新增「匯出JSON檔案」按鈕,用makePersonalBackup產生跟雲端備份同一種格式的資料,透過瀏覽器原生Blob+下載連結機制存成本機檔案,檔名含編號/年份/日期方便辨識,不經過雲端 | 前: v1.13-001 / 進入1.13系列,版號改成全檔案統一對齊。本檔這輪內容未變動,僅標記版號起點 | 前: v1.12-079 / 新增「靜謐灰調」主題(quiet):參考 Hallmark 設計技能(github.com/Nutlope/hallmark)的Quiet目錄主題精神——低彩度/近中性暖灰色系(#17161a背景+#8a8377暖灰褐強調色),不靠鮮豔色相搶眼,靠明暗與粗細建立層次。是目前所有深色主題裡唯一走低彩度中性路線的(其餘neon/forest/sunset/ocean都是高飽和度強調色),在強調色色相軸上跟既有主題明顯區隔開。主題選單新增這個選項 | 前: v1.12-078 / 2項修正:(1)移除LINE質感綠主題(跟森系植癒風的抹茶綠太相近,不易區分)(2)修正5個新主題(neon/forest/sunset/ocean)的嚴重視覺bug——原本的萬用選擇器[class*="bg-amber-6"]等會把「帶透明度」的amber class(如bg-amber-600/15半透明按鈕)誤判成跟純色一樣,直接套用完全不透明的強調色,導致原本設計成柔和半透明的按鈕/邊框變成過曝的實心色塊,在深色背景襯托下像在發光。加上精確比對的透明度規則,依source order覆蓋掉粗略規則,還原原本的透明層次感 | 前: v1.12-077 / 新增4個主題:森系植癒風(forest,#121a15深森綠黑+#4ade80抹茶綠強調色)、日落金(sunset,#18120b深可可暖黑+#f59e0b琥珀金強調色)、LINE質感綠(linegreen,#111b12深墨綠黑+#06c755 LINE官方綠強調色)、海洋藍(ocean,#0b1329深海午夜藍+#0ea5e9天空青藍強調色)。全部依background/surface/accent/text四色規格實作,取代amber強調色,主題選單一併加上對應的漸層預覽色 | 前: v1.12-076 / 新增「霓虹科技」主題(neon):沉浸式深色科技藍黑背景(#0b0f19)+青藍霓虹毛玻璃卡片+強調色升級為電光青色系(#38bdf8/#0ea5e9),邊框跟輸入框聚焦帶發光陰影特效。主題選單新增這個選項,用深藍到青色的漸層當預覽色 | 前: v1.12-075 / 穴道知識庫加憑證檢查閘門:進入頁面時先確認今天有沒有通過每日密碼解鎖,沒有就提示先去公告頁面解鎖;通過的話再檢查憑證是否有效,無效就清空本機快取並擋住存取。加settings prop讓AcupointPage能拿到code/lockAutoTime | 前: v1.12-074 / 2項主題調整:(1)「質感玻璃」改名為「黑紫色」(2)新增「極簡白」主題(apple),依Apple官方網站設計語言分析文件實作:中性灰階不帶紫色調+單一藍色強調色(#0066cc取代amber)+按鈕改膠囊型圓角。主題選單改3x2排列(6個選項) | 前: v1.12-073 / 新增SmoothUI風格主題「質感玻璃」(smooth):深色底(#0d0d18)+玻璃模糊卡片(backdrop-blur)+加大圓角+強調色從amber換成鮮豔紫色。主題選單改3欄排列(5個選項),用紫黑漸層當這個選項的預覽色 | 前: v1.12-072 / 穴道知識庫加2功能:(1)展開內容最下方加LINE分享按鈕,點擊可用Flex分享該穴道完整資訊(位置/保健用途/按摩手法/注意事項)給指定好友(2)加愛心收藏按鈕,收藏後該穴道會排到所屬部位列表最上面,存在本機不會遺失 | 前: v1.12-071 / 穴道知識庫搜尋框下方加最近搜尋紀錄:輸入停頓800ms後存進本機(最多5筆,去重複,最新排前面),顯示成可點擊的小標籤,點了直接帶入搜尋框重新查詢 | 前: v1.12-070 / 穴道知識庫搜尋加強:(1)注意事項欄位也能被搜尋到,例如搜「孕婦」能找出所有孕婦禁按/慎用的穴道,不再侷限於名稱跟關鍵字(2)如果是靠注意事項比對到的,收合狀態下會先預覽那段文字(⚠️開頭),不用每筆都點開才看得到 | 前: v1.12-069 / 穴道知識庫搜尋框加X清除鈕,有輸入內容時右側才會出現,點了一鍵清空 | 前: v1.12-068 / 穴道知識庫改用外部JSON檔案讀取(./data/acupoints.json),AcupointPage改成fetchAcupoints()動態載入(有loading/error狀態),不再依賴common.js內嵌的常數 | 前: v1.12-067 / 穴道知識庫大擴充:從140+筆完整資料匯入(足部小腿/肩膀/上背/下背/臀部大腿/手臂/頭部共7大部位,144個穴道),AcupointPage改成兩層篩選:第一層部位分頁,第二層依所選部位動態產生的經脈子篩選,搜尋框維持原本的名稱/症狀關鍵字搜尋。目前只有中文,越南文欄位先留空由前端自動fallback顯示中文,之後可以陸續補上 | 前: v1.12-066 / 新增穴道知識庫功能:首頁圖示列新增「穴道知識」入口(跟圖表/建議同級),新增AcupointPage元件,支援依名稱或症狀關鍵字搜尋(中越文皆可),點擊展開查看位置/保健用途/按摩手法/注意事項,底部附保健參考免責聲明 | 前: v1.12-065 / 5項修正:(1)備份區塊/登出區塊/拒接名單說明,全部改用翻譯key,補齊越南語系(2)備份冷卻60秒時,連「備份到雲端」按鈕也一起鎖住,不讓短時間內重複備份 | 前: v1.12-064 / 移除「系統設定」頁的標題列(重複多餘),並用-mt-4消除上方多出來的空白 | 前: v1.12-063 / 5項修正:(1)備份大幅簡化,只保留雲端備份,移除範圍代碼/JSON匯出匯入等舊機制(2)雲端備份說明文字簡化(3)新增「每日第一次登入驗證密碼後自動備份」勾選設定(4)拒接名單說明文字放大調亮(不再是灰色小字)(5)月份明細/公告/設定彈窗90%改成80% | 前: v1.12-062 / 5項修正:(1)備份到雲端成功後,查詢按鈕冷卻60秒(Google Drive寫入後不會馬上查得到)(2)拒接名單加持續顯示的條件說明文字(3)移除設定頁的「本服務本機/連線狀況」那一列,保留憑證卡片跟連線申請流程(4)修正嚴重bug:settingsAlert判斷邏輯,新老師第一次登入(從沒有confirmedProfile快照)被誤判成「有未確認變更」冒出紅色驚嘆號,改成沒快照時不算有變更 | 前: v1.12-061 / 3項修正:(1)修正嚴重bug:NoticeManagePage沒有接收onLogout參數,SettingsPage呼叫時也沒往下傳,導致點公告詳情(需要密碼鎖屏時)崩潰報錯Can't find variable: onLogout(2)彈窗高度改成動態:SettingsPage自己內部依subTab決定高度(設定/公告=90%,其餘子分頁=50%),不再由App層級統一寫死;客戶管理(app-level tab)改50%;月份明細維持90%(3)ChartPage/CustomerPage/SuggestPage/自約/備份/違規,標題列統一補上sticky置頂(之前只有月份明細跟公告/設定有) | 前: v1.12-060 / 4項修正:(1)彈窗改成首頁一律渲染在背景,子頁面用彈窗蓋在上面,上方空白處才看得到首頁(不是整頁切換導致背景空白)(2)拿掉往下滑動關閉手勢,只保留點空白處關閉(3)各彈窗標題列縮小文字+置中+減少padding,不再佔掉太多70%版面(4)修正嚴重bug:index.html舊版備份代碼hash自動登入邏輯,遇到LINE LIFF登入導轉留下的access_token網址片段會誤判成合法備份代碼,把亂碼存進settings.code,導致首頁編號顯示變成一長串token字串。加上排除判斷+長度合理性檢查,並對已污染的app-settings加防護(code過長視為無效) | 前: v1.12-059 / 子頁面版面大改版:月份明細/客戶管理/公告/圖表/建議/違規/備份/設定,全部改成從螢幕下方滑出的70%高度彈出視窗(BottomSheetModal,定義在app-core.js),蓋在首頁上面而不是整頁切換,解決在LINE內建瀏覽器裡看到「兩個X」的問題(LINE自己的關閉鈕+APP自己的X重複)。移除各頁面自己的X按鈕,改成點上方空白處或往下滑動手勢關閉 | 前: v1.12-058 / 新增雲端備份功能(取代原本行為代碼設計,更簡單):直接用老師編號存取GAS的Backups工作表,「備份到雲端」一鍵存檔,換手機登入後「查詢雲端備份」找到就能直接還原,不用透過LINE分享或行為代碼 | 前: v1.12-057 / 新增備份專頁功能:index.html刻意保留不呼叫liff.init(離線記帳需求),改在safety-report.html(正式LIFF端點)加backupView模式,liff.init已成功呼叫,shareTargetPicker能正常運作。完整JSON備份區塊新增「在LINE查看／分享備份」按鈕導過去 | 前: v1.12-056 / 修正bug:「傳送」按鈕改用sendTicketFlex(導去safety-report.html正式LIFF端點代發),不再直接呼叫liff.shareTargetPicker——index.html從沒呼叫liff.init(不是正式LIFF端點),導致Promise靜默失敗,按了完全沒反應 | 前: v1.12-055 / 備份功能改善LINE內建瀏覽器體驗:偵測是否在LIFF環境內,(1)範圍代碼加「傳送」按鈕,用liff.shareTargetPicker讓人選要傳給誰(含傳給自己)(2)完整JSON備份匯出後,LINE內建瀏覽器常常不會跳出下載提示,加「複製完整備份內容」按鈕當備援,可以貼到LINE Keep或記事本保存 | 前: v1.12-054 / 修正bug:拒接名單送出狀態(blSubmitted)改存localStorage,之前純用React state切分頁/重整就消失,現在持久保存 | 前: v1.12-053 / 拒接申請補上服務項目/事發時間(方便主管核對監視器畫面),送出時一併帶上 | 前: v1.12-052 / 修正bug:上一版漏了把gasBlacklistSubmit/gasBlacklistCheck/gasBlacklistApprove/gasBlacklistSearch加進bridge匯入清單,導致送出拒接申請報錯找不到變數 | 前: v1.12-051 / 新增拒接黑名單功能:客戶管理頁新增「拒接名單」分頁,自動列出流水裡標記拒接的客人,可送出審核申請(K代碼,跟其他票證系統一致的Flex分享+檢查核准流程) | 前: v1.12-050 / 「首頁版面顯示」設定區塊改用翻譯key(t.homeLayoutXxx),之前寫死中文,切換越南文時沒有跟著變 | 前: v1.12-049 / 新增首頁版面設定:三個開關控制A(快速加支數)/B(今日流水列表)/C(狀態選擇)要不要顯示在首頁,關閉後仍可從今日日期進編輯畫面操作 | 前: v1.12-048 / 安全修正:鎖屏「忘記密碼」不再能自助直接重設(這會讓非本人也能繞過鎖屏,失去防護意義),改成引導登出→走登入頁的忘記密碼(需主管審核)。順便加上登出前建議先備份的提醒。NoticeDetailModal的鎖屏也同步改成一樣邏輯,傳入onLogout | 前: v1.12-047 / Flex分享訊息補上越南文判斷:有ticketSeq的用第2碼(1=中文2=越南文),沒有的(連線碼/舊版request code)改用settings.lang判斷 | 前: v1.12-046 / 所有傳送行為代碼改用Flex分享(common.js新增sendTicketFlex共用函式,導去safety-report.html代發,因為shareTargetPicker一定要透過liff.line.me網址啟動才能用):憑證展期/連線碼/基資店資request code共4處 | 前: v1.12-045 / 移除系統設定頁的「重設自訂密碼」區塊(改到鎖屏畫面提供,見app-core.js的ForgotPwdModal) | 前: v1.12-044 / 系統設定新增「登出／切換帳號」按鈕(不刪本機資料,月報表/客戶資料庫都是依編號存的,換帳號登入原本資料還在) | 前: v1.12-043 / 系統設定新增「重設自訂密碼」功能,沿用忘記密碼那套鍵盤流程,不用先驗證舊密碼直接設新的 | 前: v1.12-042 / 客戶管理:更新客戶資料時不再直接覆蓋,舊版本存進history陣列,列表每列右側加(N)標籤顯示歷史筆數,點了展開列出過去的壓力/施力部位記錄 | 前: v1.12-041 / 系統設定/公告管理頁標題列改成sticky置頂(超過一頁滾動時,標題+✕不會跟著捲走) | 前: v1.12-040 / 兩項修正:(1)保護密碼自動上鎖時間改成下拉選單(5/10/20/30/40/50/60/120分鐘),修正之前notice-liff.html誤寫入lockAutoTime:99999999污染本機設定的bug(2)系統設定/自約/客戶管理/公告/圖表/建議/違規/備份,標題統一改跟✕關閉按鈕同一排(不再是App層級通用置頂列,改由各頁面自己處理) | 前: v1.12-039 / 複製名單格式加上公告編號+摘要(方便主管/老師直接關聯是哪一則公告,不用只看到一串內部編號) | 前: v1.12-038 / 公告管理頁改版:(1)列表項目改三排式(編號・日期・圓框頭像+發文者/標題摘要/主子分類+開啟次數置右),移除列表上的分享按鈕(2)編輯頁新增「誰有看」「誰沒看」區塊各自附複製按鈕,底部按鈕改成修改/下架/分享到LINE三顆並排 | 前: v1.12-037 / 設定頁完全移除左側分頁列(改由首頁圖示導向所有子頁面,backup/manage新增首頁圖示) | 前: v1.12-036 / 設定頁分頁移除基資/店資(已改由首頁左上角彈窗處理,底層邏輯不受影響) | 前: v1.12-035 / 推播圖示改成LINE品牌綠色圓形小圖示(不再是📲emoji) | 前: v1.12-034 / 公告Flex卡片改版+列表加推播按鈕:(1)GAS的_buildNoticeFlex加入人員徽章(圓框頭像圖示+編號,標題下方)+內容後面加「編號 主分類 子分類 發布日」這行meta資訊(2)已發布公告列表每一則旁邊多一顆📲推播按鈕,不用先進編輯或新建流程,任何一則都能直接推播到自己的LINE | 前: v1.12-033 / 修正兩個bug:(1)gasPushNoticeFlexToMe忘記加進bridge匯入清單導致推播按鈕報錯找不到變數(2)發布成功後「發布公告」按鈕沒有跟著鎖住,現在會保持灰色不能重複按 | 前: v1.12-032 / 新建公告接LINE推播:發布成功後不再自動關閉視窗,改成留在頁面上顯示「推播到我的LINE」按鈕(用code查安全回報那邊收集到的LINE身分,查不到會提示先去登記)+「查誰還沒看」按鈕(沿用既有的noticeUnread動作) | 前: v1.12-031 / 首頁圖示改版+建議功能實作:(1)自約/公告/圖表/建議/違規5個分頁按鈕從TABS移除,改用首頁圖示進入(2)SuggestPage移除假資料,改接真正的GAS(submitSuggestion/listSuggestions),送出建議會真的存進Sheet,清單真的從GAS撈 | 前: v1.12-030 / 公告分類分頁改用完整8分類清單:不再從現有公告資料推導(避免有分類還沒被用過就不會出現在分頁),改讀GAS發布時一併附上的mainCats(含中越文對照),固定顯示「全部」+8個主分類共9個按鈕(3x3排列),依語系自動切換中文/越南文標籤 | 前: v1.12-029 / 首頁設定新增「保護密碼」區塊:關閉首頁密碼要求的開關+自動上鎖時間(可調整,最小5分鐘,預設60分鐘,取代原本寫死的5分鐘) | 前: v1.12-028 / 公告列表細部調整+憑證狀態整合:(1)分類分頁改3欄(原4欄文字被吃),點主分類後下方多一列子分類可再篩選(2)公告編號從第一排移到分類標籤之後(3)本機優先(還沒發布)的公告加綠底白字「本機」標籤(4)CredentialCard整合進既有「老師專屬憑證」那行,不再是獨立卡片,加憑證期限+離職日/已逾期原因顯示,展期按鈕改成到期前7天就會出現(不用等真的失效),移除卡片裡的離職按鈕(離職移到店資彈窗) | 前: v1.12-027 / 公告列表大改版:(1)標題下方加分類分頁(全部+最多6個主分類,從現有公告資料取不重複主分類,不用另外查Categories表)(2)每則公告第一排最前面加公告編號(3)加下架/上架:編輯頁下方新增按鈕,呼叫GAS toggleNoticeStatus,下架後列表仍看得到但灰字+加下架標籤,一般老師端(notices.json實際發布內容)會被過濾掉(4)editNotice核准後,GAS回傳最終欄位值(含AI產生的越南文),前端直接套用到本機列表,不用等下次發布就能看到完整結果 | 前: v1.12-025 / 重新正確加入離職+憑證展期功能(CredentialCard元件):上一版(v023)bridge匯入清單裡`buildReqLink`重複宣告(跟後面既有的申請碼系統匯入撞名),導致Babel轉譯整個檔案失敗、index.html跟著崩潰(白畫面"網站更新中")。這次改成只加缺少的識別字(gasVerifyKey/gasLeaveTeacher/gasSubmitAction/gasCheckAction/getMyKey),不重複加已存在的(buildReqLink/hasMyKey),並額外做了「解構清單重複識別字」專門檢查(TypeScript語法檢查器抓不到這種錯誤,只有真的用Babel轉譯才會抓到) | 前: v1.12-022 / 公告列表照新規格重排:第二排依序👤發布人/👁開啟次數(依主管選的人數或人次)/👍已讀人數/主子分類(受顯示開關控制)/時間(置右)。第一排文字改用主管選的標題或摘要(listText設定) | 前: v1.12-021 / 公告列表版面調整:第一排只留摘要+編輯鈕(主分類移出);第二排右側改放主/子分類(合併顯示,如"薪資・調整")+開啟次數(👁圖示+數字,取代原本的已讀人數,開啟次數是更寬鬆的被動記錄指標) | 前: 語系選項從基資分頁移到首頁設定的主題下方(語系是個人偏好,不屬於需要主管審核的基資,放首頁設定更直覺) | 前: 版次對齊(內容未變動):跟隨common.js/index.html/auth.html/notice-modal.js這次的整理點同步版號,方便日後從標題/檔頭確認全套部署是否一致 | 前: 公告分頁:移除進入公告頁後的提示文字段落(點右上新增公告...那句)。新增公告的權限限制(限主管supervisor+admin)在v034已完成(canManage判斷),此次確認沿用 | 前:hotfix:公告編輯權限判斷修正(admin查admin.cfg雜湊,不是staff.json role) | 前: 新增公告完整流程接功能(033)
// 注意:此檔為 type="text/babel",獨立作用域,需自行宣告 hooks 與 bridge
const{useState,useEffect,useCallback,useMemo}=React;
const{SkReveal}=window.MP;
const{normEmail,isValidEmail,doEmailBackupNow,gasAnalyze,gasAddNotice,gasEditNotice,noticeSummary,noticeTitle,getNoticeReadCount,getNoticeShow,getNoticeListText,getNoticeCountType,getNoticeMainCats,getNoticesLocal,fetchNotices,gasVerifyKey,gasLeaveTeacher,gasSubmitAction,gasCheckAction,gasBlacklistSubmit,gasBlacklistCheck,gasBlacklistApprove,gasBlacklistSearch,gasBackupSubmit,gasBackupCheck,gasBackupFetch,gasDebugEcho,HIDE_COMPANY_FEATURES,INDEX_LIFF_ID,getMyLineUserId,setMyLineUserId,clearMyLineUserId,getLineLogoutFlag,setLineLogoutFlag,clearLineLogoutFlag,gasToggleNoticeStatus,gasSubmitSuggestion,gasListSuggestions,gasPushNoticeFlexToMe,getMyKey,LS,getKeyConfig,saveKeyConfig,buildDynamicKey,getCK,xEnc,xDec,fnv,adminHash,genAdminAct,revokeHash,approveHash,supApproveHash,genSimpleAct,isValidPin,lockPwdCred,gasSetInitialPwd,encWithKey,decWithKey,actKey,genActWithToken,verifyActToken,genReqCode,parseReqCode,decReqCode,identifyReqCode,buildReqLink,sendTicketFlex,parseReqHash,genConnReq,parseConnReq,genSupReq,parseSupReq,genConfirmCode,verifyConfirmCode,confirmCodeIsBound,genUUID,getDeviceId,SUP_LEVELS,supLevelName,getGHConfig,saveGHConfigLocal,saveGHConfig,ghReadFile,ghWriteFile,ghAppendLine,ghRemoveLine,readStaff,writeStaff,checkApproved,writeApproval,loadStores,saveStores,getApproved,saveApproved,addApproved,addLog,getLogs,fmtLog,fmtDate,THEMES,SKILL_KEYS,SKILL_SHORT,SKILL_PRICES,SKILL_COLORS,SK,SBG,STC,canWork,toB36,fromB36,dim,dow,bizDate,bizParts,dk,eDay,stamp,calcSal,eMon,newSlip,slipSvcLabel,SERVICES,PRESS_LEVELS,BODY_PARTS,CLIENT_REQS,custKey,loadCustDB,getCust,upsertCust,getGasUrl,setGasUrl,gasCall,hasMyKey,issueKey,claimMyKey,deleteCust,searchCustDB,recentCust,custLastSlip,slipStartTime,loadTagHistory,addTagHistory,visitStats,collectSlips,collectAllSlips,tagStats,searchSlips,personalChartStats,bookTitleName,BOOK_TITLES,fetchAcupoints,clearAcupointsCache,checkCredentialValid,encMonth,decBackup,dataMonthRange,encRange,decRange,makePersonalBackup,parsePersonalBackup,restorePersonalBackup,TW_REGIONS,LANG_SCHOOLS,T}=window.MP;
// v1.13-075:common.js 較舊(沒有這些函式)時用安全預設值,避免整頁掛掉
const{bindClaimNow=async()=>({ok:false}),bindVerify=async()=>'error',readUnboundNotice=()=>null,clearUnboundNotice=()=>{},localHasPersonalData=()=>true,backupUploadAllowed=()=>true}=window.MP;
function fmtSyncTime(iso){try{const d=new Date(iso);const p=n=>String(n).padStart(2,"0");return d.getFullYear()+"/"+p(d.getMonth()+1)+"/"+p(d.getDate())+" "+p(d.getHours())+":"+p(d.getMinutes())}catch(_e){return ""}}

// 1.13版圖表重構:原本公司層級的班別比/性別比/上工人數/在線人數(loadStats讀stats.json)整個移除改成個人資料分析——
// 討論結論:(1)區間切換(月/年/自訂範圍)留後再做,目前先用「本年度」當單一區間(2)熱力圖/長條圖都先做樣版,不急著二選一
// (3)沿用原本的分頁切換UI(4)時間軸動態抓這個區間資料實際出現的最早/最晚小時,不同區間各自動態決定,不訂死一個全域範圍
// (5)「只統計完整周」提案討論後改成:單周/單日的即時資料永遠照常顯示,只有做跨多周加總比較(周幾趨勢/加訪趨勢這兩個分頁)
// 才排除掉本週(可能還沒過完)的資料,本週目前的即時數字另外用一行文字顯示,不整個隱藏看不到。詳見DEV_NOTES §45
function ChartPage({t,settings,onClose}){
  const[sub,setSub]=useState('heat');
  const SUBS=[['heat',t.chartTabHeat],['weekday',t.chartTabWeekday],['extra',t.chartTabExtra]];
  const year=settings.year||new Date().getFullYear();
  // 目前先用「本年度」當統計區間(區間切換功能留後再加),之後加了範圍選擇,這裡改傳對應範圍的流水即可,
  // 下面的personalChartStats本身就是「這個區間」各自動態算最早/最晚小時+動態週排除,不用額外改寫
  const allSlips=useMemo(()=>collectAllSlips(settings.code,year),[settings.code,year]);
  const stats=useMemo(()=>personalChartStats(allSlips.map(s=>({time:s.startTime,units:s.units}))),[allSlips]);
  const WD_ZH=['日','一','二','三','四','五','六'];
  const WD_VI=['CN','T2','T3','T4','T5','T6','T7'];
  const WD=t===T.zh?WD_ZH:WD_VI;
  const noData=stats.totalSlips===0&&stats.curWeek.slips===0;
  // 熱力圖:weekday(縱)×hour(橫,動態只顯示minHour~maxHour),顏色深淺依單位數佔最大值比例
  const heatView=()=>{
    const hours=stats.hourOrder||[];
    if(hours.length===0)return<p className="text-sm text-gray-500 text-center py-8">{t.chartNoSlipData}</p>;
    const max=Math.max(1,...stats.heat.flat());
    const order=[1,2,3,4,5,6,0]; // 周一~周日的顯示順序
    return(<div className="space-y-2">
      <p className="text-xs text-gray-500">{t.chartHeatDesc}</p>
      <div className="overflow-x-auto">
        <div style={{display:'inline-block'}}>
          <div className="flex gap-[2px] pl-6 mb-1">{hours.map(h=>(<span key={h} className="text-[9px] text-gray-600 tabular-nums" style={{width:16,textAlign:'center'}}>{h}</span>))}</div>
          {order.map(wd=>(<div key={wd} className="flex items-center gap-[2px] mb-[2px]">
            <span className="text-[10px] text-gray-500 w-5 text-right pr-1">{WD[wd]}</span>
            {hours.map(h=>{const v=stats.heat[wd][h]||0;const ratio=v/max;const bg=v===0?'rgba(255,255,255,0.03)':`rgba(217,119,6,${0.15+ratio*0.75})`;return<div key={h} title={`${WD[wd]} ${h}:00 — ${v}`} style={{width:16,height:16,background:bg,borderRadius:3}}></div>})}
          </div>))}
        </div>
      </div>
      {stats.curWeek.slips>0&&<p className="text-xs text-amber-400/90 pt-1">{(t.chartCurWeekNote||'').replace('{0}',stats.curWeek.slips)}</p>}
    </div>);
  };
  // 長條圖:周幾單位數趨勢(idea 2),x軸固定周一~周日,排除本週(跨週加總比較)
  const weekdayView=()=>{
    const max=Math.max(1,...stats.weekdayTotals);
    const order=[1,2,3,4,5,6,0];
    const total=stats.weekdayTotals.reduce((a,b)=>a+b,0);
    if(total===0)return<p className="text-sm text-gray-500 text-center py-8">{t.chartNoSlipData}</p>;
    return(<div className="space-y-2">
      <p className="text-xs text-gray-500">{t.chartWeekdayDesc}</p>
      <div className="space-y-1.5">{order.map(wd=>{const v=stats.weekdayTotals[wd]||0;return(<div key={wd} className="flex items-center gap-2"><span className="text-[11px] text-gray-500 w-5 text-right">{WD[wd]}</span><div className="flex-1 h-4 bg-white/[0.03] rounded-sm overflow-hidden"><div className="h-full rounded-sm" style={{width:(v/max*100)+'%',background:'#D97706'}}></div></div><span className="text-[10px] tabular-nums w-6 text-gray-500">{v||''}</span></div>)})}</div>
      {stats.curWeek.slips>0&&<p className="text-xs text-amber-400/90 pt-1">{(t.chartCurWeekNote||'').replace('{0}',stats.curWeek.slips)}</p>}
    </div>);
  };
  // 長條圖:單日流水數超過1筆的分布趨勢(idea 3),排除本週(跨週加總比較)
  const extraView=()=>{
    const keys=['2','3','4','5+'];
    const vals=keys.map(k=>stats.extraDist[k]||0);
    const max=Math.max(1,...vals);
    const total=vals.reduce((a,b)=>a+b,0);
    return(<div className="space-y-2">
      <p className="text-xs text-gray-500">{t.chartExtraDesc}</p>
      {total===0?<p className="text-sm text-gray-500 text-center py-6">{t.chartNoSlipData}</p>:
      <div className="space-y-1.5">{keys.map((k,i)=>{const v=vals[i];return(<div key={k} className="flex items-center gap-2"><span className="text-[11px] text-gray-500 w-8 text-right">+{k}</span><div className="flex-1 h-4 bg-white/[0.03] rounded-sm overflow-hidden"><div className="h-full rounded-sm" style={{width:(v/max*100)+'%',background:'#7C3AED'}}></div></div><span className="text-[10px] tabular-nums w-10 text-gray-500">{v?`${v} ${t.chartExtraDaysUnit}`:''}</span></div>)})}</div>}
      {stats.curWeek.extraDays>0&&<p className="text-xs text-amber-400/90 pt-1">{(t.chartCurWeekNote||'').replace('{0}',stats.curWeek.slips)}</p>}
    </div>);
  };
  return(<div className="fi space-y-4">
    <div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.tabChart}</h2></div>
    <div className="flex gap-1 bg-white/[0.03] rounded-lg p-1 overflow-x-auto">{SUBS.map(([id,label])=>(<button key={id} onClick={()=>setSub(id)} className={`flex-1 whitespace-nowrap px-3 py-1.5 rounded-md text-xs font-semibold ${sub===id?'bg-amber-600 text-white':'text-gray-500'}`}>{label}</button>))}</div>
    {noData?<p className="text-sm text-gray-500 text-center py-8">{t.chartNoSlipData}</p>:(<div className="space-y-3">
      {sub==='heat'&&heatView()}
      {sub==='weekday'&&weekdayView()}
      {sub==='extra'&&extraView()}
      <p className="text-[11px] text-gray-500 text-center">{t.statTotal} {stats.totalSlips} · {t.chartUpdatedAt}：{new Date(stats.updatedAt).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</p>
      <p className="text-[10px] text-gray-600 text-center">{t.chartMockupHint}</p>
    </div>)}
  </div>);
}

// v1.13-073:首次綁定LINE(這個瀏覽器第一次拿到這個 userId)時的雲端同步——不再直接上傳(會把雲端原有備份蓋成空的):
//  雲端沒備份→本機有記錄就上傳;雲端有備份→一律不自動動作,存旗標 my-bind-pending(暫停自動上傳)並跳訊息讓使用者選(本機沒記錄=問是否還原;兩邊都有=選哪一份)
async function bindSyncCloud(uid,settings){
  const year=settings.year||bizParts().y;
  let r=null;try{r=await gasBackupCheck(uid)}catch(_e){}
  if(!r||!r.ok)return{status:'error'};
  const has=localHasPersonalData(settings.code,year);
  if(!r.found){
    if(has){try{const obj=makePersonalBackup(settings.code,year);const pj=JSON.stringify({store:settings.store||'',gender:settings.gender||'',shift:settings.shift||'',workStart:settings.workStart||'',workEnd:settings.workEnd||''});await gasBackupSubmit(uid,settings.code,year,JSON.stringify(obj),pj)}catch(_e){}}
    return{status:'uploaded'};
  }
  const pend={uid:uid,year:r.year,updatedAt:r.updatedAt,cloudOnly:!has}; // cloudOnly=這邊沒有記錄:不自動還原,跳訊息問使用者
  try{localStorage.setItem('my-bind-pending',JSON.stringify(pend))}catch(_e){}
  return{status:'choose',pend:pend};
}
function BackupSection({settings,t,onUpdate,lineUserId}){
  // 雲端備份:直接用編號存進GAS,換手機後查詢就能還原,不用行為代碼/LINE分享這一層
  const[cloudBusy,setCloudBusy]=useState(false);
  const[cloudMsg,setCloudMsg]=useState(null);
  // 1.13-019:Email雲端備份——填了Email,每日第一次開啟App會自動備份到雲端(app-core.js的doDailyEmailBackup);儲存Email當下也立刻備份一次
  const[emailInput,setEmailInput]=useState(settings.email||'');const[emailMsg,setEmailMsg]=useState(null);const[emailBusy,setEmailBusy]=useState(false);
  const saveEmail=async()=>{
    const em=normEmail(emailInput);
    if(em&&!isValidEmail(em)){setEmailMsg({ok:false,text:t.emailInvalid||'Email 格式不正確'});return}
    const updated=Object.assign({},settings,{email:em});
    if(onUpdate)onUpdate(updated);
    if(!em){setEmailMsg({ok:true,text:t.emailClearedMsg});return}
    setEmailBusy(true);setEmailMsg(null);
    const r=await doEmailBackupNow(updated);
    setEmailBusy(false);
    setEmailMsg(r&&r.ok?{ok:true,text:t.emailSavedMsg}:{ok:false,text:(t.emailSavedFailMsg||'')+((r&&r.error)||'')});
  };
  const[cloudCheck,setCloudCheck]=useState(null); // null=還沒查/{found:false}/{found:true,year,updatedAt}
  const[cloudConfirm,setCloudConfirm]=useState(false);
  const[cooldownUntil,setCooldownUntil]=useState(0); // 備份成功後,查詢按鈕要冷卻到這個時間點才能按(Google Drive寫入後不會馬上就查得到)
  const[cooldownTick,setCooldownTick]=useState(0);
  useEffect(()=>{if(!cooldownUntil)return;const iv=setInterval(()=>setCooldownTick(x=>x+1),1000);return()=>clearInterval(iv)},[cooldownUntil]);
  const cooldownLeft=cooldownUntil?Math.max(0,Math.ceil((cooldownUntil-Date.now())/1000)):0;
  // 1.13版:LINE登入按鈕移到SettingsPage(語系設定下方),這裡透過props接收lineUserId,不再自己管理登入狀態
  // v1.13-012:雲端備份正式開放,不再有CLOUD_BACKUP_DISABLED/測試用假userId這類暫時性開關——
  // 2026-10-01已實測verify過GAS↔Sheets↔Drive這條路本身沒問題(見DEV_NOTES §31),真正的識別一律用登入拿到的真實lineUserId。
  // 手動「備份到雲端」/「查詢雲端備份」/還原這幾個按鈕拿掉,改成:只要設定頁登入LINE,每日第一次打開App時
  // (app-core.js的doDailyAutoCloudBackup)就會自動備份一次,使用者不用自己記得按。
  // doCloudCheck/doCloudRestore函式本身保留(隱藏不刪除),只是沒有UI入口呼叫,方便之後如果要在別的地方
  // (例如換新裝置時的還原流程)重新接上
  const doCloudBackup=async()=>{
    if(!lineUserId){setCloudMsg({ok:false,text:t.lineLoginRequiredMsg||'請先用LINE登入才能使用雲端備份'});return}
    if(!localHasPersonalData(settings.code,settings.year)){setCloudMsg({ok:false,text:'這裡還沒有任何記錄，為避免覆蓋雲端原有備份，已取消備份'});return}
    setCloudBusy(true);setCloudMsg(null);
    try{
      const obj=makePersonalBackup(settings.code,settings.year);
      const jsonStr=JSON.stringify(obj);
      const profileJson=JSON.stringify({store:settings.store||'',gender:settings.gender||'',shift:settings.shift||'',workStart:settings.workStart||'',workEnd:settings.workEnd||''});
      const r=await gasBackupSubmit(lineUserId,settings.code,settings.year,jsonStr,profileJson);
      if(r&&r.ok){setCloudMsg({ok:true,text:t.cloudBackedUpMsg.replace('{0}',settings.year)});setCooldownUntil(Date.now()+60000)}
      else setCloudMsg({ok:false,text:(r&&r.error)||'備份失敗'});
    }catch(e){setCloudMsg({ok:false,text:String(e)})}
    setCloudBusy(false);
  };
  // 暫時性除錯工具:排查雲端備份POST資料遺失問題用,跟doCloudBackup用完全一樣的參數組合,
  // 但呼叫debugEcho(不做任何實際寫入),直接把GAS實際收到什麼原樣顯示出來。確認完問題後這整段要移除
  const[debugResult,setDebugResult]=useState(null);
  const[debugBusy,setDebugBusy]=useState(false);
  const doDebugEcho=async()=>{
    if(!lineUserId){setDebugResult({ok:false,error:'請先登入LINE'});return}
    setDebugBusy(true);setDebugResult(null);
    try{
      const obj=makePersonalBackup(settings.code,settings.year);
      const jsonStr=JSON.stringify(obj);
      const r=await gasDebugEcho({lineUserId:lineUserId,code:settings.code,year:settings.year,jsonData:jsonStr});
      setDebugResult(r);
    }catch(e){setDebugResult({ok:false,error:String(e)})}
    setDebugBusy(false);
  };
  const doCloudCheck=async()=>{
    if(!lineUserId){setCloudMsg({ok:false,text:t.lineLoginRequiredMsg||'請先用LINE登入才能使用雲端備份'});return}
    if(cooldownLeft>0)return;
    setCloudBusy(true);setCloudMsg(null);setCloudConfirm(false);
    try{
      const r=await gasBackupCheck(lineUserId);
      if(r&&r.ok)setCloudCheck(r);
      else setCloudMsg({ok:false,text:(r&&r.error)||'查詢失敗'});
    }catch(e){setCloudMsg({ok:false,text:String(e)})}
    setCloudBusy(false);
  };
  const doCloudRestore=async()=>{
    if(!lineUserId){setCloudMsg({ok:false,text:t.lineLoginRequiredMsg||'請先用LINE登入才能使用雲端備份'});return}
    setCloudBusy(true);setCloudMsg(null);
    try{
      const r=await gasBackupFetch(lineUserId);
      if(r&&r.ok){
        let obj;try{obj=JSON.parse(r.jsonData)}catch(_e){setCloudMsg({ok:false,text:'備份內容毀損'});setCloudBusy(false);return}
        const parsed=parsePersonalBackup(obj);
        if(!parsed.ok){const map={notBackup:t.jsonNotBackup,broken:t.jsonBroken,modified:t.jsonModified};setCloudMsg({ok:false,text:map[parsed.reason]||t.jsonBroken});setCloudBusy(false);return}
        restorePersonalBackup(parsed);
        setCloudMsg({ok:true,text:'✓ 已還原，重新整理頁面套用'});
        setTimeout(()=>location.reload(),1200);
      }else{setCloudMsg({ok:false,text:(r&&r.error)||'還原失敗'})}
    }catch(e){setCloudMsg({ok:false,text:String(e)})}
    setCloudBusy(false);
  };
  const doJsonExport=async()=>{
    try{
      const obj=makePersonalBackup(settings.code,settings.year);
      const jsonStr=JSON.stringify(obj,null,2);
      const today=new Date();
      const dateStr=today.getFullYear()+String(today.getMonth()+1).padStart(2,'0')+String(today.getDate()).padStart(2,'0');
      const fileName=`備份_${settings.code}_${settings.year}_${dateStr}.json`;
      // LINE內建瀏覽器(WebView)對<a download>這種傳統下載機制支援不完整,點了常常沒反應。
      // 優先偵測手機原生分享功能能不能分享檔案,支援的話跳出分享選單(可以選「儲存到檔案」、傳給自己、AirDrop等),
      // 不支援(例如舊版瀏覽器)才fallback回傳統下載機制
      try{
        const file=new File([jsonStr],fileName,{type:'application/json'});
        if(navigator.canShare&&navigator.canShare({files:[file]})){
          await navigator.share({files:[file],title:fileName});
          setCloudMsg({ok:true,text:t.jsonExportOk||'已匯出JSON檔案'});
          return;
        }
      }catch(shareErr){
        if(shareErr&&shareErr.name==='AbortError')return; // 使用者自己取消分享,不算失敗,不用顯示錯誤訊息
      }
      const blob=new Blob([jsonStr],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;a.download=fileName;
      document.body.appendChild(a);a.click();document.body.removeChild(a);
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setCloudMsg({ok:true,text:t.jsonExportOk||'已匯出JSON檔案'});
    }catch(e){setCloudMsg({ok:false,text:t.jsonExportFail||'匯出失敗'})}
  };
  // 1.13版:匯入本地備份檔,從開場畫面搬過來,跟匯出湊成一對,不再只是新裝置啟動時的一次性機會
  const[importBusy,setImportBusy]=useState(false);
  const doImportFile=async(file)=>{
    if(!file)return;
    setImportBusy(true);setCloudMsg(null);
    try{
      const text=await file.text();
      const obj=JSON.parse(text);
      const parsed=parsePersonalBackup(obj);
      if(!parsed.ok){const map={notBackup:t.jsonNotBackup,broken:t.jsonBroken,modified:t.jsonModified};setCloudMsg({ok:false,text:map[parsed.reason]||t.jsonBroken});setImportBusy(false);return}
      restorePersonalBackup(parsed);
      setCloudMsg({ok:true,text:'✓ 已還原，重新整理頁面套用'});
      setTimeout(()=>location.reload(),1200);
    }catch(_e){setCloudMsg({ok:false,text:t.jsonBroken});setImportBusy(false)}
  };
  // v1.13-012:備份頁UI依是否登入LINE整個分岔——
  // 沒登入LINE:只顯示手動匯出/匯入區塊(雲端備份需要身分識別,沒登入就不提供)
  // 有登入LINE:雲端備份改成全自動(每日第一次開啟App時由app-core.js觸發),這裡不再放手動備份/查詢/還原按鈕,
  // 只留靜態說明文字告知使用者「已自動備份」,手動匯出/匯入仍然保留當作額外備援管道
  // v1.13-068 UI 改版:明確分成三塊——①LINE 自動備份 ②Email 雲端備份 ③手動匯出/匯入;各有編號、標題與狀態標籤,去掉卡片框改分隔線,
  // 說明字 14px、除錯工具降成最底一行。功能與原本完全相同(LINE 區塊沒登入時改顯示「未開啟」說明,不再整塊隱藏)。
  const zh=t===T.zh;
  const Pill=({on,children})=>(<span className={`text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${on?'bg-emerald-500/15 text-emerald-400':'border border-white/[0.15] text-gray-300'}`}>{children}</span>);
  const Head=({n,title,pill})=>(<div className="flex items-center gap-2.5 mb-2"><span className="w-[26px] h-[26px] rounded-full bg-amber-400 text-gray-950 text-sm font-extrabold flex items-center justify-center flex-shrink-0">{n}</span><h4 className="flex-1 text-lg font-bold text-gray-100">{title}</h4>{pill}</div>);
  const emailOn=!!(settings&&settings.email);
  const showEmail=emailOn&&!lineUserId&&((window.MP&&window.MP.emailBackupLegacy)?window.MP.emailBackupLegacy(settings.code):false); // v1.14-076 Email 選項移除,已綁者 LINE 未綁前維持
  return(<div className="pt-2 pb-4">
    <p className="text-sm text-gray-400 leading-relaxed pb-3">{showEmail?(zh?'LINE 綁定前，先維持原本的 Email 備份；綁定 LINE 後改用 LINE 自動備份。':'Trước khi liên kết LINE, vẫn giữ sao lưu Email cũ.'):(zh?'備份以 LINE 為準：登入 LINE 後自動備份，換手機登入就能還原。':'Sao lưu theo LINE.')}</p>
    <section className="border-t border-white/[0.1] py-5">
      <Head n="1" title={zh?'LINE 自動備份':'Sao lưu LINE tự động'} pill={<Pill on={!!lineUserId}>{lineUserId?(zh?'✓ 已開啟':'✓ Đã bật'):(zh?'未開啟':'Chưa bật')}</Pill>}/>
      <p className="text-sm text-gray-400 leading-relaxed">{lineUserId?(t.cloudAutoBackupActiveMsg||t.cloudBackupDesc):(zh?'用 LINE 登入後，每天第一次開啟 App 會自動備份到雲端，換手機後登入就能還原。目前本裝置尚未用 LINE 登入。':'Sau khi đăng nhập LINE, mỗi ngày lần mở đầu tiên sẽ tự động sao lưu lên đám mây. Thiết bị này chưa đăng nhập LINE.')}</p>
      {lineUserId&&<button onClick={doCloudBackup} disabled={cloudBusy} style={{backgroundColor:'#047857',color:'#fff'}} className="mt-3 w-full h-12 rounded-xl text-white text-[15px] font-bold disabled:opacity-60 active:opacity-85">{cloudBusy?(zh?'備份中…':'Đang sao lưu…'):(zh?'立即備份':'Sao lưu ngay')}</button>}
      {lineUserId&&cloudMsg&&<p className={`mt-2 text-sm ${cloudMsg.ok?'text-emerald-400':'text-red-400'}`}>{cloudMsg.text}</p>}
    </section>
    {showEmail&&(<section className="border-t border-white/[0.1] py-5">
      <Head n="2" title={t.emailBackupTitle||'Email 雲端備份'} pill={<Pill on={emailOn}>{emailOn?(zh?'✓ 已設定':'✓ Đã đặt'):(zh?'未設定':'Chưa đặt')}</Pill>}/>
      <p className="text-sm text-gray-400 leading-relaxed">{t.emailBackupDesc}</p>
      <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={emailInput} onChange={e=>{setEmailInput(e.target.value);setEmailMsg(null)}} placeholder="name@example.com" className="mt-3 w-full h-12 bg-white/[0.06] border border-white/[0.1] rounded-xl px-3.5 text-base text-gray-100 focus:outline-none focus:border-amber-400"/>
      {emailMsg&&<p className={`mt-2 text-sm ${emailMsg.ok?'text-emerald-400':'text-red-400'}`}>{emailMsg.text}</p>}
      <button onClick={saveEmail} disabled={emailBusy} className="mt-3 w-full h-12 rounded-xl bg-amber-400 text-gray-950 text-[15px] font-bold disabled:opacity-60 active:opacity-85">{emailBusy?'…':t.emailSaveBtn}</button>
      <p className="mt-3 text-[13px] text-amber-300 leading-relaxed">{t.emailPrivacy}</p>
    </section>)}
    <section className="border-t border-white/[0.1] py-5">
      <Head n={showEmail?"3":"2"} title={zh?'手動匯出／匯入':'Xuất / nhập thủ công'} pill={<Pill on={false}>{zh?'自己保管':'Tự lưu'}</Pill>}/>
      <p className="text-sm text-gray-400 leading-relaxed">{t.jsonExportDesc||'下載一份本年度資料的JSON檔案，自行保存在手機或電腦，不上傳雲端。'}</p>
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        <button onClick={doJsonExport} className="h-12 rounded-xl border border-white/[0.15] text-gray-100 text-[15px] font-semibold active:bg-white/[0.08]">{zh?'匯出備份檔':(t.jsonExportBtn||'Xuất')}</button>
        <label className="h-12 rounded-xl border border-white/[0.15] text-gray-100 text-[15px] font-semibold flex items-center justify-center cursor-pointer active:bg-white/[0.08]">
          {importBusy?(t.restoreImporting||'處理中…'):(zh?'匯入備份檔':(t.restoreImportBtn||'Nhập'))}
          <input type="file" accept=".json,application/json" className="hidden" disabled={importBusy} onChange={e=>{const f=e.target.files&&e.target.files[0];doImportFile(f);e.target.value=''}}/>
        </label>
      </div>
      {!lineUserId&&cloudMsg&&<p className={`mt-2 text-sm ${cloudMsg.ok?'text-emerald-400':'text-red-400'}`}>{cloudMsg.text}</p>}
    </section>
    {lineUserId&&(<details className="border-t border-white/[0.1] pt-3">
      <summary className="min-h-[44px] flex items-center justify-between text-[15px] text-gray-300 cursor-pointer list-none"><span>{zh?'疑難排解':'Khắc phục sự cố'}<span className="block text-[13px] text-gray-500">{zh?'暫時性除錯工具，排查完問題後會移除':'Công cụ gỡ lỗi tạm thời'}</span></span><span className="text-gray-500">›</span></summary>
      <div className="pt-2 space-y-2">
        <button onClick={doDebugEcho} disabled={debugBusy} className="w-full h-11 rounded-xl border border-white/[0.12] text-gray-300 text-sm disabled:opacity-50">{debugBusy?'檢查中…':'除錯：檢查GAS實際收到什麼'}</button>
        {debugResult&&<pre className="bg-black/40 rounded-lg p-2 text-[11px] text-gray-300 overflow-x-auto whitespace-pre-wrap break-all">{JSON.stringify(debugResult,null,2)}</pre>}
      </div>
    </details>)}
  </div>);
}

/* ══════════ Settings ══════════ */
/* ══════════ Settings (slim — admin/supervisor 移至 auth.html) ══════════ */
// 客管分頁(老師端:流水hashtag統計 + 姓名/手機搜流水,不碰自約客)
function CustomerPage({t,settings,onClose}){
  const[mode,setMode]=useState('search'); // 預設客戶管理(搜尋)
  const[openTag,setOpenTag]=useState(null);
  const[openHistory,setOpenHistory]=useState(null); // 目前展開歷史記錄的客戶key
  const[q,setQ]=useState('');
  const[editCust,setEditCust]=useState(null);const[delConfirm,setDelConfirm]=useState(false);
  const[blSubmitting,setBlSubmitting]=useState(null); // 目前正在送出中的候選key
  const blSubKey='bl-submitted-'+settings.code;
  const[blSubmitted,setBlSubmittedRaw]=useState(()=>{try{return LS.get(blSubKey)||{}}catch(_e){return {}}}); // key -> {reqId,status}
  const setBlSubmitted=(updater)=>{setBlSubmittedRaw(prev=>{const next=typeof updater==='function'?updater(prev):updater;try{LS.set(blSubKey,next)}catch(_e){}return next})};
  const[blCheckBusy,setBlCheckBusy]=useState(null);
  const year=settings.year||new Date().getFullYear();
  const custList=useMemo(()=>{return (q||'').trim()?searchCustDB(settings.code,q):recentCust(settings.code,10)},[q,settings.code,mode,editCust]);
  const saveCust=()=>{if(!editCust)return;upsertCust(settings.code,editCust);setEditCust(null)};
  const allSlips=useMemo(()=>collectAllSlips(settings.code,year),[settings.code,year]);
  const tags=useMemo(()=>tagStats(allSlips),[allSlips]);
  const blCandidates=useMemo(()=>{
    const seen={};const out=[];
    allSlips.filter(s=>s.blacklist&&(s.custName||'').trim()&&(s.custPhone||'').trim()).forEach(s=>{
      const key=(s.custPhone||'')+'|'+(s.custName||'')+'|'+(s.custTitle||'')+'|'+s.id;
      if(seen[key])return;seen[key]=true;
      const ms=s.startAt||s.createdAt;const d=new Date(ms);
      const startAtStr=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
      out.push({key,custName:s.custName,custTitle:s.custTitle,custPhone:s.custPhone,reason:s.blacklistReason||'騷擾',svc:s.svc||'',startAt:startAtStr});
    });
    return out;
  },[allSlips]);
  const doBlSubmit=async(cand)=>{
    setBlSubmitting(cand.key);
    try{
      const r=await gasBlacklistSubmit(settings.code,cand.custName,cand.custTitle,cand.custPhone,cand.reason,cand.svc,cand.startAt);
      if(r&&r.ok){setBlSubmitted(m=>({...m,[cand.key]:{reqId:r.reqId,status:'pending'}}))}
      else{alert((r&&r.error)||'送出失敗')}
    }catch(e){alert(String(e))}
    setBlSubmitting(null);
  };
  const doBlRecheck=async(key)=>{
    const rec=blSubmitted[key];if(!rec)return;
    setBlCheckBusy(key);
    try{const r=await gasBlacklistCheck(rec.reqId);if(r&&r.ok)setBlSubmitted(m=>({...m,[key]:{...m[key],status:r.status}}))}catch(_e){}
    setBlCheckBusy(null);
  };
  const doBlShare=(cand,reqId)=>{
    const base=location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html';
    const link=buildReqLink(base,reqId);
    sendTicketFlex('🚫 拒接申請審核通知','請協助審核'+settings.code+'號老師的拒接申請，代碼：',link);
  };
  const fmtDT=(s)=>`${s.month}/${s.day} ${String(new Date(s.startTime).getHours()).padStart(2,'0')}:${String(new Date(s.startTime).getMinutes()).padStart(2,'0')}`;
  const tagSlips=openTag?allSlips.filter(s=>(s.tags||[]).includes(openTag)):[];
  const found=mode==='search'?searchSlips(allSlips,q):[];
  const slipRow=(s)=>(<div key={s.id} className="flex items-center gap-2 px-3 py-2 bg-white/[0.03] border border-white/[0.05] rounded-lg"><span className="text-sm font-bold text-amber-300 min-w-[3rem]">{slipSvcLabel(s,t===T.zh?"zh":"vi")}</span><span className="text-xs text-gray-400 tabular-nums w-20">{fmtDT(s)}</span><div className="flex-1 min-w-0"><span className="text-xs text-gray-300">{s.custName||''}{s.custTitle?' '+bookTitleName(s.custTitle,t===T.zh?'zh':'vi'):''}</span>{s.tags&&s.tags.length>0&&<span className="text-[10px] text-gray-500 ml-1">{s.tags.map(x=>'#'+x).join(' ')}</span>}</div>{s.custPhone&&<span className="text-[10px] text-gray-500">{s.custPhone}</span>}</div>);
  return(<div className="fi space-y-3 max-w-lg mx-auto px-4 py-2">
    <div className="sticky top-0 z-10 -mx-4 px-4 pt-1 bg-gray-950"><h2 className="text-xl font-bold text-gray-100 py-1">{t.custMgmt}</h2>
    {/* v1.13-146:改底線式2分頁;「拒接名單」分頁隱藏不刪(mode==='blacklist'區塊與相關函式保留,只是沒有入口) */}
    <div className="flex border-b border-white/[0.08] -mx-4 px-4">
      <button onClick={()=>setMode('search')} className={`px-4 min-h-[44px] text-[15px] font-semibold border-b-[3px] ${mode==='search'?'text-amber-400 border-amber-500':'text-gray-500 border-transparent'}`}>{t.custSearchBtn}</button>
      <button onClick={()=>setMode('tags')} className={`px-4 min-h-[44px] text-[15px] font-semibold border-b-[3px] ${mode==='tags'?'text-amber-400 border-amber-500':'text-gray-500 border-transparent'}`}>{t.custTagStats}</button>
      {false&&<button onClick={()=>setMode('blacklist')} className="px-4 min-h-[44px] text-[15px] font-semibold text-red-400">{t.blacklistTab||'拒接名單'}</button>}
    </div></div>
    {mode==='blacklist'&&(<div className="space-y-2">
      {blCandidates.length===0&&<p className="text-sm text-gray-500 text-center py-8">{t.blacklistNoCandidate||'目前沒有標記拒接的客人，請先在流水詳情勾選拒接'}</p>}
      {blCandidates.map(cand=>{
        const sub=blSubmitted[cand.key];
        return(<div key={cand.key} className="bg-white/[0.03] border border-red-500/20 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center gap-2"><span className="text-sm text-gray-200 font-semibold">{cand.custName}{cand.custTitle?bookTitleName(cand.custTitle,t===T.zh?'zh':'vi'):''}</span><span className="text-xs text-gray-500">{cand.custPhone}</span></div>
          <p className="text-xs text-red-400">{t.blacklistReasonLabel||'拒接原因'}：{cand.reason}</p>
          <p className="text-[11px] text-gray-500">{cand.svc||'—'}・{cand.startAt}</p>
          {!sub?(
            <button onClick={()=>doBlSubmit(cand)} disabled={blSubmitting===cand.key} className="w-full py-2 rounded-lg bg-red-600 text-white text-sm font-bold disabled:opacity-50">{blSubmitting===cand.key?'送出中…':(t.blacklistSubmitBtn||'送出拒接申請')}</button>
          ):(<div className="space-y-1.5">
            <p className="text-[11px] text-gray-500 font-mono">{t.ticketCode}：{sub.reqId}</p>
            <p className={`text-xs font-semibold ${sub.status==='approved'?'text-emerald-400':sub.status==='rejected'?'text-red-500':'text-amber-400'}`}>{sub.status==='approved'?(t.ticketApproved||'已核准！'):sub.status==='rejected'?'已拒絕':(t.ticketPending||'尚未核准，請稍候')}</p>
            {sub.status==='pending'&&(<div className="flex gap-2">
              <button onClick={()=>doBlShare(cand,sub.reqId)} className="flex-1 py-2 rounded-lg bg-[#06C755] text-white text-xs font-bold">{t.ticketSend}</button>
              <button onClick={()=>doBlRecheck(cand.key)} disabled={blCheckBusy===cand.key} className="flex-1 py-2 rounded-lg bg-white/[0.06] text-gray-300 text-xs font-semibold disabled:opacity-50">{blCheckBusy===cand.key?'…':(t.ticketCheckBtn||'重新檢查核准情形')}</button>
            </div>)}
          </div>)}
        </div>);
      })}
      <p className="text-sm text-amber-300 text-center pt-2 leading-relaxed">{t.blacklistTabHint}</p>
    </div>)}
    {mode==='tags'&&(<div className="space-y-2">
      {tags.length===0&&<p className="text-sm text-gray-500 text-center py-8">{t.custNoTags}</p>}
      {tags.length>0&&<div className="flex flex-wrap gap-2 pt-1">{tags.map(({tag,count})=>(<button key={tag} onClick={()=>setOpenTag(openTag===tag?null:tag)} className={`inline-flex items-center gap-1.5 rounded-full px-3.5 min-h-[40px] text-[15px] ${openTag===tag?'bg-amber-600 text-white':'bg-white/[0.05] border border-white/[0.08] text-gray-200'}`}>#{tag}<span className="text-xs opacity-70">{count}</span></button>))}</div>}
      {openTag&&<div className="space-y-1.5 pt-2"><p className="text-xs text-gray-400 font-semibold">#{openTag} · {tagSlips.length}</p>{tagSlips.map(slipRow)}</div>}
    </div>)}
    {mode==='search'&&(<div className="space-y-2">
      <input value={q} onChange={e=>setQ(e.target.value)} placeholder={t.custSearchPlaceholder} className="w-full min-h-[46px] bg-white/[0.06] border border-white/[0.08] rounded-xl px-3.5 text-base text-gray-100 focus:outline-none focus:border-amber-500"/>
      {custList.length>0&&<p className="text-xs text-gray-500 px-1">{(q||'').trim()?'':(t===T.zh?'最近 · ':'Gần đây · ')}{custList.length}{t===T.zh?' 位':''}</p>}
      {custList.length===0&&<p className="text-sm text-gray-500 text-center py-6">{(q||'').trim()?t.noMatch:t.custNoRecent}</p>}
      <div className="space-y-1.5">{custList.map((c,i)=>{const last=custLastSlip(settings.code,year,c.custName,c.custTitle,c.custPhone);const key=c.custPhone?('p:'+c.custPhone):('n:'+(c.custName||'')+'|'+(c.custTitle||''));const hist=c.history||[];const histOpen=openHistory===key;return(<div key={i}>
        <div className="flex items-center gap-2 px-3.5 min-h-[60px] bg-white/[0.03] border border-white/[0.05] rounded-xl">
          <div onClick={()=>setEditCust({custName:c.custName||'',custTitle:c.custTitle||'',custPhone:c.custPhone||'',pressBody:c.pressBody||'',pressFoot:c.pressFoot||'',parts:c.parts||[]})} className="flex items-center gap-2 flex-1 min-w-0 active:opacity-70 py-2"><div className="flex-1 min-w-0"><p className="text-base font-semibold text-gray-100 truncate">{c.custName||''}{c.custTitle&&<span className="text-[13px] font-normal text-gray-400 ml-1">{bookTitleName(c.custTitle,t===T.zh?'zh':'vi')}</span>}</p>{c.custPhone&&<p className="text-[13px] text-gray-500 tabular-nums">{c.custPhone}</p>}</div><div className="text-right flex-shrink-0">{last&&last.svc&&<p className="text-[13px] font-bold text-amber-300">{slipSvcLabel(last,t===T.zh?"zh":"vi")}</p>}{last&&<p className="text-xs text-gray-500 tabular-nums whitespace-nowrap">{last.month}/{last.day}</p>}</div></div>
          {hist.length>0&&<button onClick={()=>setOpenHistory(histOpen?null:key)} className={`text-xs min-w-[40px] min-h-[36px] px-2.5 rounded-full font-semibold flex-shrink-0 ${histOpen?'bg-amber-600 text-white':'bg-white/[0.06] text-gray-400'}`}>({hist.length})</button>}
        </div>
        {histOpen&&(<div className="mt-1.5 ml-2 pl-3 border-l-2 border-white/[0.08] space-y-1.5 fi">{hist.slice().reverse().map((h,hi)=>(
          <div key={hi} className="bg-white/[0.02] rounded-lg px-2.5 py-2 text-[11px] text-gray-400">
            <p className="text-gray-500">{h.lastAt?new Date(h.lastAt).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'}</p>
            {(h.pressBody||h.pressFoot)&&<p>{t.pressBody}：{h.pressBody?t['press'+h.pressBody.charAt(0).toUpperCase()+h.pressBody.slice(1)]:'—'}　{t.pressFoot}：{h.pressFoot?t['press'+h.pressFoot.charAt(0).toUpperCase()+h.pressFoot.slice(1)]:'—'}</p>}
            {h.parts&&h.parts.length>0&&<p>{t.strengthParts}：{h.parts.map(p=>t['part'+p.charAt(0).toUpperCase()+p.slice(1)]).join('、')}</p>}
          </div>
        ))}</div>)}
      </div>)})}</div>
    </div>)}
    {editCust&&(<div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center" onClick={()=>setEditCust(null)}><div className="su bg-gray-900 w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}><div className="p-4 border-b border-white/[0.06] flex items-center justify-between"><h3 className="text-lg font-bold text-gray-100">{t.custEditTitle}</h3><button onClick={()=>setEditCust(null)} className="text-gray-500 text-sm">✕</button></div><div className="p-4 space-y-3">
      <div className="grid grid-cols-2 gap-2"><input value={editCust.custName} onChange={e=>setEditCust({...editCust,custName:e.target.value})} placeholder={t.custName} className="bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 min-h-[46px] text-base text-gray-100 focus:outline-none focus:border-amber-500"/><select value={editCust.custTitle} onChange={e=>setEditCust({...editCust,custTitle:e.target.value})} className="bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 min-h-[46px] text-base text-gray-200 focus:outline-none focus:border-amber-500"><option value="">{t.custTitle}</option>{BOOK_TITLES.map(o=><option key={o.v} value={o.v}>{o[t===T.zh?'zh':'vi']}</option>)}</select></div>
      <input value={editCust.custPhone} onChange={e=>setEditCust({...editCust,custPhone:e.target.value})} inputMode="numeric" placeholder={t.custPhone} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 min-h-[46px] text-base text-gray-100 focus:outline-none focus:border-amber-500"/>
      <div className="grid grid-cols-1 gap-3"><div><label className="text-xs text-gray-400 block mb-1">{t.pressBody}</label><div className="flex gap-1.5">{PRESS_LEVELS.map(pl=>(<button key={pl} onClick={()=>setEditCust({...editCust,pressBody:editCust.pressBody===pl?'':pl})} className={`flex-1 min-h-[40px] rounded-lg text-sm ${editCust.pressBody===pl?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{t['press'+pl.charAt(0).toUpperCase()+pl.slice(1)]}</button>))}</div></div><div><label className="text-xs text-gray-400 block mb-1">{t.pressFoot}</label><div className="flex gap-1.5">{PRESS_LEVELS.map(pl=>(<button key={pl} onClick={()=>setEditCust({...editCust,pressFoot:editCust.pressFoot===pl?'':pl})} className={`flex-1 min-h-[40px] rounded-lg text-sm ${editCust.pressFoot===pl?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{t['press'+pl.charAt(0).toUpperCase()+pl.slice(1)]}</button>))}</div></div></div>
      <div><label className="text-xs text-gray-400 block mb-1">{t.strengthParts}</label><div className="flex flex-wrap gap-2">{BODY_PARTS.map(bp=>(<button key={bp} onClick={()=>{const arr=editCust.parts||[];setEditCust({...editCust,parts:arr.includes(bp)?arr.filter(x=>x!==bp):[...arr,bp]})}} className={`px-3.5 min-h-[40px] rounded-full text-sm ${(editCust.parts||[]).includes(bp)?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{t['part'+bp.charAt(0).toUpperCase()+bp.slice(1)]}</button>))}</div></div>
      <button onClick={saveCust} className="w-full min-h-[52px] rounded-xl bg-amber-600 text-white text-[17px] font-bold">{t.save}</button><button onClick={()=>{if(delConfirm){deleteCust(settings.code,editCust.custName,editCust.custTitle,editCust.custPhone);setEditCust(null);setDelConfirm(false)}else{setDelConfirm(true);setTimeout(()=>setDelConfirm(false),3000)}}} className={`w-full min-h-[48px] mt-1 rounded-xl text-[15px] font-semibold ${delConfirm?"bg-red-600 text-white":"text-red-400"}`}>{delConfirm?(t.custDelConfirm||"再按一次確認刪除"):(t.custDelBtn||"刪除此客戶")}</button>
    </div></div></div>)}
  </div>);
}
// 圖表分頁(老師端:讀stats.json快照顯示班別比/性別比)
function AcupointPage({t,settings}){
  const isVi=t===T.vi;
  const lang=isVi?'vi':'zh';
  const fb=(obj)=>(obj&&(obj[lang]||obj.zh))||''; // 越南文還沒補的欄位,自動fallback顯示中文
  const code=settings&&settings.code;
  // 憑證檢查閘門:gate為null(檢查中)/locked(今天還沒通過每日密碼解鎖)/invalid(憑證已失效)/ok(可以看)
  // v1.13-068 離線優先:本機已有穴道快取且今天仍在解鎖期內 → 先直接 ok 畫出內容,憑證有效性改在背景確認(失效才踢掉並清快取)
  const[gate,setGate]=useState(()=>{
    try{
      if(!code||!localStorage.getItem(ACUPOINTS_CACHE_KEY))return null;
      if(!HIDE_COMPANY_FEATURES){const lat=(settings&&settings.lockAutoTime)||60;const ut=parseInt(localStorage.getItem('notice-pwd-unlock-'+code)||'0',10)||0;if(Date.now()-ut>lat*60*1000)return null}
      return 'ok';
    }catch(_e){return null}
  });
  useEffect(()=>{
    (async()=>{
      if(!code){setGate('ok');return} // 沒有code理論上不會發生,容錯不擋
      if(!HIDE_COMPANY_FEATURES){
        try{
          const lockAutoTime=(settings&&settings.lockAutoTime)||60;
          const unlockTs=parseInt(localStorage.getItem('notice-pwd-unlock-'+code)||'0',10)||0;
          if(Date.now()-unlockTs>lockAutoTime*60*1000){setGate('locked');return}
        }catch(_e){}
      }
      try{
        const valid=await checkCredentialValid(code);
        if(!valid){clearAcupointsCache();setGate('invalid');return}
        setGate('ok');
      }catch(_e){setGate('ok')} // 容錯不擋
    })();
  },[code]);
  const[data,setData]=useState(null); // null=載入中,{bodyParts,points,error?}
  const[bp,setBp]=useState('');
  const[meridian,setMeridian]=useState('all');
  const[q,setQ]=useState('');
  const[openId,setOpenId]=useState(null);
  const[history,setHistory]=useState(()=>LS.get('acupoint-search-history')||[]);
  useEffect(()=>{if(gate==='ok')fetchAcupoints().then(d=>{setData(d);if(d.bodyParts&&d.bodyParts.length)setBp(d.bodyParts[0].id)})},[gate]);
  useEffect(()=>{setMeridian('all');setOpenId(null)},[bp]); // 換部位時重置經脈篩選跟展開狀態
  // 輸入停頓500ms後才記錄,避免每打一個字就存一次;打完字很快清空的話不記錄(代表可能是打錯字)
  useEffect(()=>{
    const kw=q.trim();
    if(!kw)return;
    const tm=setTimeout(()=>{
      setHistory(h=>{
        const next=[kw,...h.filter(x=>x!==kw)].slice(0,5);
        LS.set('acupoint-search-history',next);
        return next;
      });
    },800);
    return()=>clearTimeout(tm);
  },[q]);
  const[favorites,setFavorites]=useState(()=>LS.get('acupoint-favorites')||[]);
  const toggleFavorite=(id)=>{
    setFavorites(f=>{
      const next=f.includes(id)?f.filter(x=>x!==id):[...f,id];
      LS.set('acupoint-favorites',next);
      return next;
    });
  };
  const bodyParts=data&&data.bodyParts||[];
  const points=data&&data.points||[];
  const bpList=useMemo(()=>{
    const arr=points.filter(a=>a.bodyPart===bp);
    return arr.slice().sort((x,y)=>{
      const fx=favorites.includes(x.id)?1:0,fy=favorites.includes(y.id)?1:0;
      return fy-fx; // 收藏的排最前面,其餘維持原順序
    });
  },[points,bp,favorites]);
  const meridianList=useMemo(()=>{
    const seen=[];const set=new Set();
    bpList.forEach(a=>{const m=fb(a.meridian);if(!set.has(m)){set.add(m);seen.push(m)}});
    return seen;
  },[bpList,lang]);
  const results=useMemo(()=>{
    let arr=bpList;
    if(meridian!=='all')arr=arr.filter(a=>fb(a.meridian)===meridian);
    const kw=q.trim().toLowerCase();
    if(kw){
      arr=arr.filter(a=>{
        if(fb(a.name).toLowerCase().includes(kw))return true;
        if(a.name.zh.toLowerCase().includes(kw))return true; // 不管語系,中文名稱也順便比對,避免打錯語系找不到
        if((a.keywords[lang]||[]).some(k=>k.toLowerCase().includes(kw))||(a.keywords.zh||[]).some(k=>k.toLowerCase().includes(kw)))return true;
        if(fb(a.caution).toLowerCase().includes(kw))return true; // 注意事項也能搜,例如搜「孕婦」找出所有孕婦禁按的穴道
        if(a.caution.zh.toLowerCase().includes(kw))return true;
        return false;
      });
    }
    return arr;
  },[bpList,meridian,q,lang]);
  if(gate===null)return(<div className="space-y-3 fi"><div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.acupointTitle}</h2></div><div className="flex justify-center py-10"><span className="w-6 h-6 border-2 border-amber-500 border-t-transparent rounded-full animate-spin"/></div></div>);
  if(gate==='locked')return(<div className="space-y-3 fi"><div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.acupointTitle}</h2></div><p className="text-sm text-gray-500 text-center py-8 px-4">{t.acupointNeedUnlock||'請先到公告頁面完成每日密碼驗證，再回來查看穴道知識庫'}</p></div>);
  if(gate==='invalid')return(<div className="space-y-3 fi"><div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.acupointTitle}</h2></div><p className="text-sm text-red-400 text-center py-8 px-4">{t.keyInvalidMsg}</p></div>);
  if(data===null)return(<div className="space-y-3 fi"><div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.acupointTitle}</h2></div><div className="flex justify-center py-10"><span className="w-6 h-6 border-2 border-amber-500 border-t-transparent rounded-full animate-spin"/></div></div>);
  if(data.error||bodyParts.length===0)return(<div className="space-y-3 fi"><div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.acupointTitle}</h2></div><p className="text-sm text-gray-600 text-center py-8">{t.acupointLoadFail||'讀取失敗，請檢查網路後重新整理'}</p></div>);
  return(<div className="space-y-3 fi">
    <div className="sticky top-0 z-10 -mx-4 px-4 pt-1 pb-2 bg-gray-950 space-y-2.5">
      <div className="relative"><input value={q} onChange={e=>setQ(e.target.value)} placeholder={t.acupointSearchPh} className="w-full h-12 bg-white/[0.06] border border-white/[0.10] rounded-xl pl-3 pr-11 text-[15px] text-gray-100 focus:outline-none focus:border-amber-400"/>{q&&<button onClick={()=>setQ('')} className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-gray-400">✕</button>}</div>
      {/* 第一層:部位底線分頁 */}
      <div className="flex gap-5 overflow-x-auto border-b border-white/[0.08]" style={{scrollbarWidth:'none'}}>
        {bodyParts.map(b=>(
          <button key={b.id} onClick={()=>setBp(b.id)} className={`flex-shrink-0 h-11 text-[15px] font-semibold whitespace-nowrap border-b-2 ${bp===b.id?'text-amber-400 border-amber-400':'text-[#aab2c0] border-transparent'}`}>{fb(b)}</button>
        ))}
      </div>
    </div>
    {/* 第二層:經脈外框小標籤 */}
    <div className="flex gap-2 overflow-x-auto pb-1" style={{scrollbarWidth:'none'}}>
      <button onClick={()=>setMeridian('all')} className={`flex-shrink-0 px-3 h-9 rounded-full text-[13px] font-medium whitespace-nowrap border ${meridian==='all'?'border-sky-400 text-sky-400 bg-sky-400/10':'border-white/[0.14] text-[#aab2c0]'}`}>{t.acupointAllMeridian||'全部經脈'}</button>
      {meridianList.map(m=>(
        <button key={m} onClick={()=>setMeridian(m)} className={`flex-shrink-0 px-3 h-9 rounded-full text-[13px] font-medium whitespace-nowrap border ${meridian===m?'border-sky-400 text-sky-400 bg-sky-400/10':'border-white/[0.14] text-[#aab2c0]'}`}>{m}</button>
      ))}
    </div>
    {history.length>0&&(<div className="flex items-center gap-2 flex-wrap"><span className="text-[13px] text-[#aab2c0] flex-shrink-0">{t.acupointRecentSearch||'最近搜尋：'}</span>{history.map((h,i)=>(<button key={i} onClick={()=>setQ(h)} className="px-3 h-8 rounded-full bg-white/[0.06] text-[13px] text-gray-300 active:bg-white/[0.12]">{h}</button>))}</div>)}
    {results.length===0&&<p className="text-[15px] text-[#aab2c0] text-center py-8">{t.acupointNoResult}</p>}
    <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
      {results.map(a=>{
        const open=openId===a.id;
        const kw=q.trim().toLowerCase();
        const nameOrKwMatch=kw&&(fb(a.name).toLowerCase().includes(kw)||a.name.zh.toLowerCase().includes(kw)||(a.keywords[lang]||[]).some(k=>k.toLowerCase().includes(kw))||(a.keywords.zh||[]).some(k=>k.toLowerCase().includes(kw)));
        const cautionMatch=kw&&!nameOrKwMatch; // 有搜尋字但不是靠名稱/關鍵字比對到的,代表是靠注意事項比對到
        return(<div key={a.id}>
          <div onClick={()=>setOpenId(open?null:a.id)} className="min-h-[52px] py-2 flex items-center justify-between cursor-pointer active:bg-white/[0.04]"><div className="flex-1 min-w-0"><span className="text-[16px] font-semibold text-gray-100">{favorites.includes(a.id)?'♥ ':''}{fb(a.name)}</span><span className="text-[13px] text-sky-400 ml-2">{fb(a.meridian)}</span>{!open&&cautionMatch&&<p className="text-[13px] text-red-400 mt-0.5 truncate">⚠️ {fb(a.caution)}</p>}</div><span className="text-gray-400 text-sm flex-shrink-0 ml-2 w-6 text-center">{open?'▲':'▼'}</span></div>
          {open&&(<div className="pb-4 space-y-3">
            <div><p className="text-[13px] text-amber-400 font-semibold mb-0.5">{t.acupointLocation}</p><p className="text-[15px] text-gray-200 leading-relaxed">{fb(a.location)}</p></div>
            <div><p className="text-[13px] text-amber-400 font-semibold mb-0.5">{t.acupointBenefit}</p><p className="text-[15px] text-gray-200 leading-relaxed">{fb(a.benefit)}</p></div>
            <div><p className="text-[13px] text-amber-400 font-semibold mb-0.5">{t.acupointTechnique}</p><p className="text-[15px] text-gray-200 leading-relaxed">{fb(a.technique)}</p></div>
            <div><p className="text-[13px] text-red-400 font-semibold mb-0.5">{t.acupointCaution}</p><p className="text-[15px] text-[#aab2c0] leading-relaxed">{fb(a.caution)}</p></div>
            <div className="flex items-center gap-3 pt-1">
              <button onClick={()=>{
                const link=location.origin+location.pathname;
                const title='🌿 '+fb(a.name);
                const body=(t.acupointLocation+'：'+fb(a.location)+'\n\n'+t.acupointBenefit+'：'+fb(a.benefit)+'\n\n'+t.acupointTechnique+'：'+fb(a.technique)+'\n\n'+t.acupointCaution+'：'+fb(a.caution));
                sendTicketFlex(title,body,link);
              }} className="w-11 h-11 rounded-full bg-[#06C755] flex items-center justify-center active:bg-[#05b34c] flex-shrink-0" title={t.acupointShareLine||'分享到LINE'}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="white"><path d="M12 2C6.48 2 2 5.85 2 10.5c0 4.15 3.53 7.63 8.31 8.34.32.07.76.21.87.48.1.25.07.63.03.88l-.14.85c-.04.25-.19.98.86.53 1.05-.44 5.68-3.35 7.75-5.73C21.24 13.9 22 12.28 22 10.5 22 5.85 17.52 2 12 2z"/></svg>
              </button>
              <button onClick={()=>toggleFavorite(a.id)} className="w-11 h-11 rounded-full bg-white/[0.08] flex items-center justify-center active:bg-white/[0.14] flex-shrink-0" title={t.acupointFavorite||'收藏，排到最上面'}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill={favorites.includes(a.id)?'#f43f5e':'none'} stroke={favorites.includes(a.id)?'#f43f5e':'#9ca3af'} strokeWidth={1.8}><path d="M12 21s-6.7-4.35-9.3-8.1C1.1 10.5 1.6 7 4.6 5.6c2.2-1 4.6-.2 5.9 1.5.5.6.9 1.3 1.5 1.3s1-.7 1.5-1.3c1.3-1.7 3.7-2.5 5.9-1.5 3 1.4 3.5 4.9 1.9 7.3C18.7 16.65 12 21 12 21z"/></svg>
              </button>
              {favorites.includes(a.id)&&<span className="text-[13px] text-rose-400">{t.acupointFavoritedHint||'已收藏，排在此部位最上方'}</span>}
            </div>
          </div>)}
        </div>);
      })}
    </div>
    <p className="text-[12px] text-[#aab2c0] text-center pt-2 leading-relaxed">{t.acupointDisclaimer}</p>
  </div>);
}
function SuggestPage({t,settings,onClose}){
  const[showAdd,setShowAdd]=React.useState(false);
  const[title,setTitle]=React.useState('');
  const[body,setBody]=React.useState('');
  const[anon,setAnon]=React.useState(false);
  const[status,setStatus]=React.useState('');
  const[busy,setBusy]=React.useState(false);
  const[list,setList]=React.useState(undefined);
  const load=()=>{gasListSuggestions().then(r=>{if(r&&r.ok)setList(r.list||[]);else setList([])}).catch(()=>setList([]))};
  React.useEffect(()=>{load()},[]);
  const closeAdd=()=>{setShowAdd(false);setTitle('');setBody('');setAnon(false);setStatus('')};
  const submit=async()=>{
    if(!title.trim()||!body.trim())return;
    setBusy(true);setStatus('');
    try{
      const r=await gasSubmitSuggestion(title.trim(),body.trim(),settings.code||'',anon);
      if(r&&r.ok){closeAdd();load()}else{setStatus('err')}
    }catch(_e){setStatus('err')}
    setBusy(false);
  };
  return(<div className="fi">
    <div className="sticky top-0 z-10 -mx-4 px-4 py-1 bg-gray-950 relative flex items-center justify-center mb-2"><h2 className="text-sm font-semibold text-gray-300">{t.suggestBox||'建議'}</h2><button onClick={()=>setShowAdd(true)} className="absolute right-4 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold active:bg-amber-700">+ {t.suggestAdd||'新建議'}</button></div>
    {list===undefined?<SkReveal ready={false} rows={3}/>:list.length===0?<p className="text-xs text-gray-600 text-center py-6">{t.suggestEmpty||'目前沒有建議'}</p>:(
    <div className="space-y-2">{list.map(s=>(<div key={s.id} className="bg-white/[0.03] border border-white/[0.05] rounded-xl px-3 py-2.5"><div className="flex items-center justify-between gap-2"><p className="text-sm text-gray-200 font-medium truncate flex-1">{s.title}</p><span className="text-[10px] text-gray-500 flex-shrink-0">{s.anon?(t.suggestAnon||'發布人：隱藏'):('發布人：'+s.author)}</span></div><div className="flex items-center justify-between gap-2 mt-1"><p className="text-[11px] text-gray-500 truncate flex-1">{s.body}</p><span className="text-[10px] text-gray-600 flex-shrink-0">{s.time}</span></div></div>))}</div>
    )}
    {showAdd&&(<div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center" onClick={closeAdd}><div className="bg-gray-900 w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl max-h-[88vh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
      <div className="p-4 border-b border-white/[0.06] flex items-center justify-between sticky top-0 bg-gray-900"><h3 className="text-base font-bold text-gray-100">{t.suggestAdd||'新建議'}</h3><button onClick={closeAdd} className="text-gray-500 text-sm">✕</button></div>
      <div className="p-4 space-y-4">
        <div><label className="text-xs text-gray-400 mb-1 block">{t.suggestTitle||'標題'}</label><input value={title} onChange={e=>setTitle(e.target.value)} placeholder={t.suggestTitlePh||'一句話說明你的建議'} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500" style={{boxSizing:'border-box'}}/></div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.suggestContent||'內容'}</label><textarea value={body} onChange={e=>setBody(e.target.value)} rows={5} placeholder={t.suggestContentPh||'詳細說明你的想法…'} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500 resize-none" style={{boxSizing:'border-box'}}/></div>
        <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={anon} onChange={e=>setAnon(e.target.checked)} className="w-4 h-4 rounded accent-amber-500"/><span className="text-sm text-gray-300">{t.suggestAnonOpt||'匿名發布（不顯示我的編號）'}</span></label>
        {status==='err'&&<p className="text-[11px] text-red-400 text-center">{t.suggestSubmitFail||'送出失敗，請再試一次'}</p>}
        <button onClick={submit} disabled={busy||!title.trim()||!body.trim()} className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold active:bg-emerald-700 disabled:opacity-50">{busy?'…':(t.suggestSubmit||'送出建議')}</button>
      </div>
    </div></div>)}
  </div>);
}
function NoticeManagePage({t,settings,onClose,onLogout}){
  const[showAdd,setShowAdd]=React.useState(false);
  const[content,setContent]=React.useState('');
  const[aiResult,setAiResult]=React.useState(null);
  const[aiStatus,setAiStatus]=React.useState('');
  const[list,setList]=React.useState(()=>{try{return getNoticesLocal()}catch(_e){return []}});
  const[noticeView,setNoticeView]=React.useState(null);
  const[canManage,setCanManage]=React.useState(false); // 主管/管理者才能新增+編輯公告
  const[editing,setEditing]=React.useState(null); // 正在編輯的公告(原始資料)
  const[editForm,setEditForm]=React.useState(null); // {cat,subcat,title,summary,body,tags}
  const[editStatus,setEditStatus]=React.useState('');
  const openNotice=(n)=>{try{if(getNoticeReadCount)getNoticeReadCount(n.id)}catch(_e){}setNoticeView(n)};
  React.useEffect(()=>{fetchNotices().then(l=>{if(Array.isArray(l))setList(l)}).catch(()=>{})},[]);
  React.useEffect(()=>{let alive=true;(async()=>{
    const code=(settings&&settings.code)||'';
    if(!code)return;
    // 先查staff.json role(主管的權威判斷方式)
    try{
      const staff=await readStaff();
      const me=(staff||[]).find(s=>String(s.code)===String(code));
      if(me&&(me.role==='supervisor'||me.role==='admin')){if(alive)setCanManage(true);return;}
    }catch(_e){}
    // 管理者不一定寫進staff.json role,權威判斷方式是admin.cfg雜湊比對(比照auth.html tryCheck邏輯)
    try{
      const res=await fetch('./admin.cfg',{cache:'no-store'});
      if(res.ok){
        const text=(await res.text()).trim();
        const lines=text.split('\n').map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));
        const myHash=adminHash(code);
        const match=lines.some(l=>{const parts=l.split(':');const h=parts.length>=2?parts[parts.length-1]:parts[0];return h===myHash});
        if(match&&alive)setCanManage(true);
      }
    }catch(_e){}
  })();return()=>{alive=false}},[settings&&settings.code]);
  const closeAdd=()=>{setShowAdd(false);setContent('');setAiResult(null);setAiStatus('')};
  const myCode=(()=>{try{return (settings&&settings.code)||''}catch(_e){return ''}})();
  const[editAiFilled,setEditAiFilled]=React.useState([]);
  const openEdit=(n,ev)=>{try{if(ev)ev.stopPropagation()}catch(_e){}setEditing(n);setEditForm({cat:n.cat||'',subcat:n.subcat||'',title:n.title||'',summary:n.summary||'',body:n.body||'',tags:n.tags||''});setEditStatus('');setEditAiFilled([]);setReadInfo(null);setUnreadInfo(null);setEditPushMsg('')};
  const closeEdit=()=>{setEditing(null);setEditForm(null);setEditStatus('');setEditAiFilled([])};
  const updEdit=(k,v)=>setEditForm(p=>Object.assign({},p,{[k]:v}));
  const FIELD_ZH={cat:'主分類',subcat:'子分類',title:'標題',summary:'摘要',tags:'標籤'};
  const submitEdit=async()=>{
    if(!editing||!editForm)return;
    setEditStatus('saving');setEditAiFilled([]);
    try{
      const r=await gasEditNotice({id:editing.id,cat:editForm.cat,subcat:editForm.subcat,title:editForm.title,summary:editForm.summary,body:editForm.body,tags:editForm.tags,code:myCode});
      if(r&&r.ok){
        setEditAiFilled(Array.isArray(r.aiFilled)?r.aiFilled:[]);
        // 本機列表直接套用GAS回傳的最終欄位(含AI補的中文欄位+AI翻的越南文),不用等下次publishNotices就能馬上看到完整結果
        const merged=r.fields||editForm;
        setList(prev=>prev.map(x=>x.id===editing.id?Object.assign({},x,merged):x));
        setLocalOverrides(prev=>Object.assign({},prev,{[editing.id]:true}));
        setEditStatus(r.viOk===false?'savedNoVi':'saved');
        setTimeout(()=>closeEdit(),4500);
      }else{setEditStatus('失敗：'+((r&&r.error)||'?'));}
    }catch(e){setEditStatus('錯誤：'+e);}
  };
  const runAI=async()=>{
    if(!content.trim()){setAiStatus('請先輸入公告內容');return;}
    setAiStatus('processing');setAiResult(null);
    try{
      const r=await gasAnalyze(content,myCode,'新增公告');
      if(r&&r.ok){setAiResult(Object.assign({body:content},r.result));setAiStatus('');}
      else{setAiStatus('AI 失敗：'+((r&&r.error)||'?'));}
    }catch(e){setAiStatus('錯誤：'+e);}
  };
  const publish=async()=>{
    if(!aiResult){setAiStatus('請先產生 AI 結果');return;}
    setAiStatus('publishing');
    try{
      const r=await gasAddNotice({cat:aiResult.cat,subcat:aiResult.subcat,title:aiResult.title,summary:aiResult.summary,body:aiResult.body||content,bodyVi:aiResult.bodyVi,tags:aiResult.tags,titleVi:aiResult.titleVi,summaryVi:aiResult.summaryVi,author:myCode,code:myCode});
      if(r&&r.ok){setAiStatus('done:'+r.id);} // 不再自動關閉,留在頁面上讓主管可以推播到LINE+查誰還沒看
      else{setAiStatus('發布失敗：'+((r&&r.error)||'?'));}
    }catch(e){setAiStatus('錯誤：'+e);}
  };
  const[pushBusy,setPushBusy]=React.useState(false);const[pushMsg,setPushMsg]=React.useState('');
  const doPushNotice=async(noticeId)=>{
    setPushBusy(true);setPushMsg('');
    try{
      const r=await gasPushNoticeFlexToMe(noticeId,myCode);
      if(r&&r.ok)setPushMsg('✓ 已推播到你的LINE');
      else if(r&&r.needBind)setPushMsg('尚未綁定LINE帳號，請先到安全回報頁面登記一次');
      else setPushMsg('推播失敗：'+((r&&r.error)||'?'));
    }catch(e){setPushMsg('推播失敗：'+e)}
    setPushBusy(false);
  };
  const[readInfo,setReadInfo]=React.useState(null);const[readBusy,setReadBusy]=React.useState(false);
  const checkRead=async(noticeId)=>{
    setReadBusy(true);
    try{const r=await gasCall('noticeReads',{noticeId,detail:true},10000);if(r&&r.ok)setReadInfo(r)}catch(_e){}
    setReadBusy(false);
  };
  const copyText=async(text)=>{try{await navigator.clipboard.writeText(text);return true}catch(_e){try{const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();document.execCommand('copy');document.body.removeChild(ta);return true}catch(_e2){return false}}};
  const[copyMsg,setCopyMsg]=React.useState('');
  const doCopy=async(text,label)=>{const ok=await copyText(text);setCopyMsg(ok?(label+'已複製'):'複製失敗');setTimeout(()=>setCopyMsg(''),2000)};
  const[editPushBusy,setEditPushBusy]=React.useState(false);const[editPushMsg,setEditPushMsg]=React.useState('');
  const doPushEdit=async()=>{
    if(!editing)return;
    setEditPushBusy(true);
    try{
      const r=await gasPushNoticeFlexToMe(editing.id,myCode);
      setEditPushMsg(r&&r.ok?'✓ 已推播':(r&&r.needBind?'尚未綁定LINE':'推播失敗'));
    }catch(_e){setEditPushMsg('推播失敗')}
    setEditPushBusy(false);
    setTimeout(()=>setEditPushMsg(''),2500);
  };
  const[unreadInfo,setUnreadInfo]=React.useState(null);const[unreadBusy,setUnreadBusy]=React.useState(false);
  const checkUnread=async(noticeId)=>{
    setUnreadBusy(true);
    try{const r=await gasCall('noticeUnread',{noticeId},10000);if(r&&r.ok)setUnreadInfo(r)}catch(_e){}
    setUnreadBusy(false);
  };
  const upd=(k,v)=>setAiResult(p=>Object.assign({},p,{[k]:v}));
  const[catTab,setCatTab]=React.useState('all');
  const[subTabSel,setSubTabSel]=React.useState('all');
  const[localOverrides,setLocalOverrides]=React.useState({}); // {id:true} 這則公告是不是套用了本機優先(還沒發布)的內容
  const mainCatsAll=React.useMemo(()=>{
    try{const v=getNoticeMainCats();if(v&&v.length)return v}catch(_e){}
    // 防呆:還沒按過「公告更新」重新發布、或Categories工作表還沒設定好時,mainCats會是空的。
    // 這種情況先退回舊做法(從目前公告資料裡抓出現過的分類),不然畫面會只剩「全部」一個按鈕看起來像壞掉。
    const s=[];const seen={};list.forEach(n=>{if(n.cat&&!seen[n.cat]){seen[n.cat]=1;s.push({zh:n.cat,vi:''})}});
    return s;
  },[list]);
  const catLabel=(zh)=>{const found=mainCatsAll.find(c=>c.zh===zh);return (settings.lang==='vi'&&found&&found.vi)?found.vi:zh};
  const subCatsPresent=React.useMemo(()=>{if(catTab==='all')return[];const s=[];const seen={};list.forEach(n=>{if(n.cat===catTab&&n.subcat&&!seen[n.subcat]){seen[n.subcat]=1;s.push(n.subcat)}});return s},[list,catTab]);
  const[toggleBusy,setToggleBusy]=React.useState(false);
  const toggleStatus=async()=>{
    if(!editing)return;
    setToggleBusy(true);
    try{
      const r=await gasToggleNoticeStatus(editing.id,myCode);
      if(r&&r.ok){
        setList(prev=>prev.map(x=>x.id===editing.id?Object.assign({},x,{status:r.status}):x));
        setEditing(prev=>prev?Object.assign({},prev,{status:r.status}):prev);
      }
    }catch(_e){}
    setToggleBusy(false);
  };
  return(<div className="fi">
    <div className="sticky top-0 z-10 -mx-4 px-4 py-1 bg-gray-950 relative flex items-center justify-center mb-2"><h2 className="text-sm font-semibold text-gray-300">{t.noticeCenter||'公告'}</h2>{canManage&&<button onClick={()=>setShowAdd(true)} className="absolute right-4 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold active:bg-amber-700">+ {t.noticeAdd||'新增公告'}</button>}</div>
    <div className="grid grid-cols-3 gap-1.5 mb-2">{[['all',t.catTabAll||'全部'],...mainCatsAll.map(c=>[c.zh,catLabel(c.zh)])].map(([k,l])=>(<button key={k} onClick={()=>{setCatTab(k);setSubTabSel('all')}} className={`py-2 rounded-lg text-[11px] font-semibold truncate px-1 ${catTab===k?'bg-amber-600 text-white':'bg-white/[0.05] text-gray-400'}`}>{l}</button>))}</div>
    {catTab!=='all'&&subCatsPresent.length>0&&(<div className="flex flex-wrap gap-1.5 mb-3">{[['all',t.catTabAll||'全部'],...subCatsPresent.map(c=>[c,c])].map(([k,l])=>(<button key={k} onClick={()=>setSubTabSel(k)} className={`px-2.5 py-1 rounded-full text-[10px] font-medium ${subTabSel===k?'bg-amber-500/20 text-amber-400 border border-amber-500/30':'bg-white/[0.04] text-gray-500 border border-transparent'}`}>{l}</button>))}</div>)}
    <div className="space-y-2 mt-3">{list.length===0?<p className="text-xs text-gray-600 text-center py-6">{t.noticeEmpty||'目前沒有公告'}</p>:list.filter(n=>(catTab==='all'||n.cat===catTab)&&(subTabSel==='all'||n.subcat===subTabSel)).slice().reverse().map(n=>{
      const listText=(typeof getNoticeListText==='function'?getNoticeListText():'summary');
      const showFlags=(typeof getNoticeShow==='function'?getNoticeShow():{cat:false,subcat:false});
      const countType=(typeof getNoticeCountType==='function'?getNoticeCountType():'people');
      const displayText=listText==='title'?(noticeTitle?noticeTitle(n,settings.lang):n.title):((noticeSummary?noticeSummary(n,settings.lang):n.summary)||n.title);
      const openN=countType==='visits'?(typeof n.openVisits==='number'?n.openVisits:0):(typeof n.openCount==='number'?n.openCount:0);
      const isOff=n.status==='off';
      const isLocal=!!localOverrides[n.id];
      return(<div key={n.id} onClick={()=>openNotice(n)} className={`bg-white/[0.03] border border-white/[0.05] rounded-xl px-3 py-2.5 active:bg-white/[0.06] cursor-pointer ${isOff?'opacity-50':''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="text-[10px] text-gray-600 font-mono flex-shrink-0">{n.id}</span>
            <span className="text-[10px] text-gray-600 flex-shrink-0">・{n.date}</span>
            <span className="w-4 h-4 rounded-full bg-amber-600/30 flex items-center justify-center flex-shrink-0"><span className="text-[8px]">👤</span></span>
            <span className="text-[10px] text-gray-500 truncate">{n.author||''}</span>
          </div>
          {canManage&&<button onClick={(ev)=>openEdit(n,ev)} className="text-[11px] px-1.5 py-0.5 rounded-full bg-white/[0.08] text-gray-300 active:bg-white/[0.15] flex-shrink-0">✏️</button>}
        </div>
        <p className={`text-sm font-medium truncate mt-1 ${isOff?'text-gray-500':'text-gray-200'}`}>{displayText}</p>
        <div className="flex items-center justify-between gap-2 mt-1">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            {(showFlags.cat&&n.cat)&&<span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 flex-shrink-0">{n.cat}{(showFlags.subcat&&n.subcat)?'・'+n.subcat:''}</span>}
            {isOff&&<span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-gray-500 flex-shrink-0">{t.noticeOffBtn||'下架'}</span>}
            {isLocal&&<span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-600 text-white flex-shrink-0">{t.noticeLocalBadge||'本機'}</span>}
          </div>
          <span className="text-[10px] text-gray-500 flex-shrink-0">👁 {openN}</span>
        </div>
      </div>);
    })}</div>
    {noticeView&&window.NoticeDetailModal&&(()=>{const NDM=window.NoticeDetailModal;return <NDM notice={noticeView} settings={settings} t={t} onClose={()=>setNoticeView(null)} onMore={()=>setNoticeView(null)} onLogout={onLogout}/>;})()}
    {editing&&editForm&&(<div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center" onClick={closeEdit}><div className="bg-gray-900 w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl max-h-[88vh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
      <div className="p-4 border-b border-white/[0.06] flex items-center justify-between sticky top-0 bg-gray-900"><h3 className="text-base font-bold text-gray-100">{t.noticeEdit||'編輯公告'} #{editing.id}</h3><button onClick={closeEdit} className="text-gray-500 text-sm">✕</button></div>
      <div className="p-4 space-y-3">
        <p className="text-sm text-red-500 font-semibold leading-relaxed">只需改中文,存檔後系統會在背景自動更新越南文翻譯;哪個欄位留空,AI 會依內文自動幫你補上。</p>
        <p className="text-sm text-red-500 font-semibold leading-relaxed">目前頁面是靜態的,每天晚上12點才會重新生成、計算已閱讀人數,所以你在重新整理後看到的還會是舊的,這是正常的。</p>
        <p className="text-sm text-red-500 font-semibold leading-relaxed">AI 翻譯及處理摘要等,每天免費是有額度的,請不要過度使用,造成額外費用。</p>
        <div className="grid grid-cols-2 gap-2"><div><label className="text-[10px] text-gray-500">主分類{!editForm.cat&&<span className="text-amber-500">（留空→AI自動判斷）</span>}</label><div className="relative"><input value={editForm.cat} onChange={e=>updEdit('cat',e.target.value)} className="w-full bg-white/[0.06] rounded-lg pl-2 pr-6 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/>{editForm.cat&&<button type="button" onClick={()=>updEdit('cat','')} className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-500 active:text-red-400 text-xs px-1">✕</button>}</div></div><div><label className="text-[10px] text-gray-500">子分類{!editForm.subcat&&<span className="text-amber-500">（留空→AI自動判斷）</span>}</label><div className="relative"><input value={editForm.subcat} onChange={e=>updEdit('subcat',e.target.value)} className="w-full bg-white/[0.06] rounded-lg pl-2 pr-6 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/>{editForm.subcat&&<button type="button" onClick={()=>updEdit('subcat','')} className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-500 active:text-red-400 text-xs px-1">✕</button>}</div></div></div>
        <div><label className="text-[10px] text-gray-500">標題{!editForm.title&&<span className="text-amber-500">（留空→AI自動生成）</span>}</label><div className="relative"><input value={editForm.title} onChange={e=>updEdit('title',e.target.value)} className="w-full bg-white/[0.06] rounded-lg pl-2 pr-6 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/>{editForm.title&&<button type="button" onClick={()=>updEdit('title','')} className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-500 active:text-red-400 text-xs px-1">✕</button>}</div></div>
        <div><label className="text-[10px] text-gray-500">摘要{!editForm.summary&&<span className="text-amber-500">（留空→AI自動生成）</span>}</label><div className="relative"><input value={editForm.summary} onChange={e=>updEdit('summary',e.target.value)} className="w-full bg-white/[0.06] rounded-lg pl-2 pr-6 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/>{editForm.summary&&<button type="button" onClick={()=>updEdit('summary','')} className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-500 active:text-red-400 text-xs px-1">✕</button>}</div></div>
        <div><label className="text-[10px] text-gray-500">內文</label><textarea value={editForm.body} onChange={e=>updEdit('body',e.target.value)} rows={5} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100 resize-none" style={{boxSizing:'border-box'}}/></div>
        <div><label className="text-[10px] text-gray-500">標籤{!editForm.tags&&<span className="text-amber-500">（留空→AI自動生成）</span>}</label><div className="relative"><input value={editForm.tags} onChange={e=>updEdit('tags',e.target.value)} className="w-full bg-white/[0.06] rounded-lg pl-2 pr-6 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/>{editForm.tags&&<button type="button" onClick={()=>updEdit('tags','')} className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-500 active:text-red-400 text-xs px-1">✕</button>}</div></div>
        {editStatus==='saving'&&<p className="text-[11px] text-amber-500 text-center">存檔中…（背景AI處理，免費空間較慢）</p>}
        {editStatus==='saved'&&<p className="text-[11px] text-emerald-500 text-center font-semibold">✓ 已存檔，越南文已同步更新{editAiFilled.length>0?('，AI 已自動補上：'+editAiFilled.map(k=>FIELD_ZH[k]||k).join('、')):''}。公告頁是快取，需等下次更新才會顯示，當下沒變是正常的。</p>}
        {editStatus==='savedNoVi'&&<p className="text-[11px] text-amber-500 text-center font-semibold">✓ 中文已存檔{editAiFilled.length===0?'':'（部分欄位待AI補，'}，AI 處理暫時失敗待補（不影響已填的中文內容）。</p>}
        {editStatus&&editStatus!=='saving'&&editStatus!=='saved'&&editStatus!=='savedNoVi'&&<p className="text-[11px] text-red-400 text-center">{editStatus}</p>}
        <div className="pt-2 border-t border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between"><p className="text-xs font-semibold text-gray-400">誰有看</p><div className="flex gap-1.5"><button onClick={()=>checkRead(editing.id)} disabled={readBusy} className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-gray-400 disabled:opacity-50">{readBusy?'查詢中…':'查詢'}</button>{readInfo&&readInfo.readers&&readInfo.readers.length>0&&<button onClick={()=>doCopy('公告編號：'+editing.id+'\n公告摘要：'+(editing.summary||editing.title||'')+'\n已閱讀（'+readInfo.readers.length+'人）：'+readInfo.readers.map(r=>r.code).join('、'),'已閱讀名單')} className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-gray-400">複製</button>}</div></div>
          {readInfo&&(readInfo.readers?<div className="bg-white/[0.03] rounded-lg p-2.5"><p className="text-[11px] text-gray-500 mb-1">共{readInfo.readers.length}人</p><div className="flex flex-wrap gap-1">{readInfo.readers.map(r=>(<span key={r.code} className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">{r.code}</span>))}</div></div>:null)}
          <div className="flex items-center justify-between"><p className="text-xs font-semibold text-gray-400">誰沒看</p><div className="flex gap-1.5"><button onClick={()=>checkUnread(editing.id)} disabled={unreadBusy} className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-gray-400 disabled:opacity-50">{unreadBusy?'查詢中…':'查詢'}</button>{unreadInfo&&unreadInfo.total>0&&<button onClick={()=>doCopy('公告編號：'+editing.id+'\n公告摘要：'+(editing.summary||editing.title||'')+'\n未閱讀（'+unreadInfo.total+'人）：\n'+['day','night','other'].map(k=>unreadInfo[k]&&unreadInfo[k].length?(k==='day'?'早班：':k==='night'?'晚班：':'未選班別：')+unreadInfo[k].join('、'):'').filter(Boolean).join('\n'),'未閱讀名單')} className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-gray-400">複製</button>}</div></div>
          {unreadInfo&&(<div className="bg-white/[0.03] rounded-lg p-2.5 space-y-1"><p className="text-[11px] text-gray-500">未讀共{unreadInfo.total}人</p>{unreadInfo.day.length>0&&<p className="text-[11px] text-gray-400">早班：{unreadInfo.day.join('、')}</p>}{unreadInfo.night.length>0&&<p className="text-[11px] text-gray-400">晚班：{unreadInfo.night.join('、')}</p>}{unreadInfo.other.length>0&&<p className="text-[11px] text-gray-400">未選班別：{unreadInfo.other.join('、')}</p>}</div>)}
          {copyMsg&&<p className="text-[11px] text-center text-emerald-400">{copyMsg}</p>}
        </div>
        <div className="pt-2 border-t border-white/[0.06] grid grid-cols-3 gap-2">
          <button onClick={submitEdit} disabled={editStatus==='saving'} className="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold active:bg-emerald-700 disabled:opacity-50">{editStatus==='saving'?'…':(t.noticeSaveBtn||'修改')}</button>
          <button onClick={toggleStatus} disabled={toggleBusy} className={`py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50 ${editing.status==='off'?'bg-emerald-600/20 text-emerald-400':'bg-red-600/20 text-red-400'}`}>{toggleBusy?'…':(editing.status==='off'?(t.noticeOnBtn||'上架'):(t.noticeOffBtn||'下架'))}</button>
          <button onClick={doPushEdit} disabled={editPushBusy} className="py-2.5 rounded-xl bg-[#06C755] text-white text-xs font-semibold active:opacity-80 disabled:opacity-50 flex items-center justify-center gap-1">{editPushBusy?'…':<svg width="12" height="12" viewBox="0 0 24 24" fill="white"><path d="M12 2C6.5 2 2 5.6 2 10c0 3.9 3.6 7.2 8.4 7.9.3.1.8.2.9.5.1.3.1.7 0 1l-.1.9c0 .3-.2 1.1 1 .6 1.1-.5 6.2-3.7 8.5-6.3C22.1 12.6 22 11.3 22 10c0-4.4-4.5-8-10-8z"/></svg>}分享
          </button>
        </div>
        {editPushMsg&&<p className="text-[11px] text-center text-gray-400">{editPushMsg}</p>}
      </div>
    </div></div>)}
    {showAdd&&(<div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center" onClick={closeAdd}><div className="bg-gray-900 w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl max-h-[88vh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
      <div className="p-4 border-b border-white/[0.06] flex items-center justify-between sticky top-0 bg-gray-900"><h3 className="text-base font-bold text-gray-100">{t.noticeAdd||'新增公告'}</h3><button onClick={closeAdd} className="text-gray-500 text-sm">✕</button></div>
      <div className="p-4 space-y-4">
        <div><label className="text-xs text-gray-400 mb-1 block">{t.noticeContentLabel||'公告內容（中文）'}</label><textarea value={content} onChange={e=>setContent(e.target.value)} rows={6} placeholder={t.noticeContentPh||'直接貼上或輸入公告內容，其他交給 AI…'} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500 resize-none" style={{boxSizing:'border-box'}}/></div>
        <button onClick={runAI} disabled={aiStatus==='processing'||aiStatus==='publishing'} className="w-full py-2.5 rounded-xl bg-sky-600 text-white text-sm font-semibold active:bg-sky-700 disabled:opacity-50">{aiStatus==='processing'?'AI 處理中…（免費空間較慢）':('✨ '+(t.noticeAIGen||'AI 產生'))}</button>
        {aiStatus&&aiStatus!=='processing'&&aiStatus!=='publishing'&&!aiStatus.startsWith('done:')&&<p className="text-[11px] text-amber-500 text-center">{aiStatus}</p>}
        {aiResult&&(<div className="space-y-2 bg-white/[0.03] rounded-xl p-3">
          <p className="text-[11px] text-gray-500">{t.noticeAIPreview||'AI 產生結果（可修改後發布）'}</p>
          <div className="grid grid-cols-2 gap-2"><div><label className="text-[10px] text-gray-500">主分類</label><input value={aiResult.cat||''} onChange={e=>upd('cat',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/></div><div><label className="text-[10px] text-gray-500">子分類</label><input value={aiResult.subcat||''} onChange={e=>upd('subcat',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/></div></div>
          <div><label className="text-[10px] text-gray-500">標題</label><input value={aiResult.title||''} onChange={e=>upd('title',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/></div>
          <div><label className="text-[10px] text-gray-500">摘要</label><input value={aiResult.summary||''} onChange={e=>upd('summary',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/></div>
          <div><label className="text-[10px] text-gray-500">標籤</label><input value={aiResult.tags||''} onChange={e=>upd('tags',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-gray-100" style={{boxSizing:'border-box'}}/></div>
          <div><label className="text-[10px] text-emerald-600">越南文標題</label><input value={aiResult.titleVi||''} onChange={e=>upd('titleVi',e.target.value)} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-emerald-500" style={{boxSizing:'border-box'}}/></div>
          <div><label className="text-[10px] text-emerald-600">越南文內容</label><textarea value={aiResult.bodyVi||''} onChange={e=>upd('bodyVi',e.target.value)} rows={3} className="w-full bg-white/[0.06] rounded-lg px-2 py-1.5 text-xs text-emerald-500 resize-none" style={{boxSizing:'border-box'}}/></div>
        </div>)}
        {aiStatus&&aiStatus.startsWith('done:')&&(<div className="space-y-2">
          <p className="text-[11px] text-emerald-500 text-center font-semibold">✓ 已發布（{aiStatus.slice(5)}號）。公告頁是快取，需等下次更新才會顯示，當下沒變是正常的。</p>
          <button onClick={()=>doPushNotice(aiStatus.slice(5))} disabled={pushBusy} className="w-full py-2.5 rounded-xl bg-[#06C755] text-white text-sm font-semibold active:bg-[#05a648] disabled:opacity-50">{pushBusy?'推播中…':'📲 推播到我的LINE'}</button>
          {pushMsg&&<p className="text-[11px] text-center text-gray-400">{pushMsg}</p>}
          <button onClick={()=>checkUnread(aiStatus.slice(5))} disabled={unreadBusy} className="w-full py-2 rounded-xl bg-white/[0.06] text-gray-400 text-xs font-semibold disabled:opacity-50">{unreadBusy?'查詢中…':'查誰還沒看'}</button>
          {unreadInfo&&(<div className="bg-white/[0.03] rounded-lg p-2.5 space-y-1"><p className="text-[11px] text-gray-500">未讀共{unreadInfo.total}人</p>{unreadInfo.day.length>0&&<p className="text-[11px] text-gray-400">早班：{unreadInfo.day.join('、')}</p>}{unreadInfo.night.length>0&&<p className="text-[11px] text-gray-400">晚班：{unreadInfo.night.join('、')}</p>}{unreadInfo.other.length>0&&<p className="text-[11px] text-gray-400">其他：{unreadInfo.other.join('、')}</p>}</div>)}
          <button onClick={closeAdd} className="w-full py-2 rounded-xl bg-white/[0.04] text-gray-500 text-xs">關閉</button>
        </div>)}
        <div className="pt-2 border-t border-white/[0.06]"><button onClick={publish} disabled={!aiResult||aiStatus==='publishing'||(aiStatus&&aiStatus.startsWith('done:'))} className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold active:bg-emerald-700 disabled:opacity-50">{aiStatus==='publishing'?'發布中…':(aiStatus&&aiStatus.startsWith('done:'))?'✓ 已發布':(t.noticePublishBtn||'發布公告')}</button></div>
      </div>
    </div></div>)}
  </div>);
}
function CredentialCard({t,settings}){
  const code=settings&&settings.code;
  const[status,setStatus]=React.useState(null); // null/checking/ok/invalid
  const[expiresAt,setExpiresAt]=React.useState('');
  const[reason,setReason]=React.useState(''); // 'left'/'expired'/''
  const[daysLeft,setDaysLeft]=React.useState(null);
  const[showRenew,setShowRenew]=React.useState(false);
  const[devId]=React.useState(()=>getDeviceId());
  const[ticketSeq,setTicketSeq]=React.useState('');const[ticketStatus,setTicketStatus]=React.useState('');const[cooldown,setCooldown]=React.useState(0);const[busy,setBusy]=React.useState(false);const[err,setErr]=React.useState('');
  const doCheck=React.useCallback(()=>{
    if(!code||!hasMyKey(code)){setStatus('ok');return}
    setStatus('checking');
    (async()=>{
      try{
        const key=getMyKey(code);
        const r=await gasVerifyKey(code,key);
        setStatus((r&&r.ok&&r.valid)?'ok':'invalid');
        setExpiresAt((r&&r.expiresAt)||'');
        setReason((r&&r.reason)||'');
        if(r&&r.expiresAt){
          const d=Math.ceil((new Date(r.expiresAt.replace(/\//g,'-')).getTime()-Date.now())/86400000);
          setDaysLeft(d);
        }else{setDaysLeft(null)}
      }catch(_e){setStatus('ok')}
    })();
  },[code]);
  React.useEffect(()=>{doCheck()},[doCheck]);
  React.useEffect(()=>{if(cooldown<=0)return;const tm=setTimeout(()=>setCooldown(c=>c>0?c-1:0),1000);return()=>clearTimeout(tm)},[cooldown]);
  const submitRenew=async()=>{
    setBusy(true);setErr('');
    try{
      const r=await gasSubmitAction('E',code,{devId});
      setBusy(false);
      if(r&&r.ok){setTicketSeq(r.seq);setTicketStatus('')}else{setErr((r&&r.error)||'送出失敗')}
    }catch(e){setBusy(false);setErr(String(e))}
  };
  const checkRenew=async()=>{
    if(cooldown>0||ticketStatus==='checking')return;
    setTicketStatus('checking');
    try{
      const r=await gasCheckAction(ticketSeq);
      if(r&&r.ok){
        if(r.status==='approved'){
          setTicketStatus('approved');
          try{const today=new Date().toISOString().slice(0,10);localStorage.setItem('key-check-date-'+code,today);localStorage.setItem('key-check-result-'+code,'ok')}catch(_e){}
          setTimeout(()=>{setShowRenew(false);setTicketSeq('');setTicketStatus('');doCheck()},1500);
        }else{setTicketStatus('pending');setCooldown(60)}
      }else{setTicketStatus('error');setCooldown(60)}
    }catch(_e){setTicketStatus('error');setCooldown(60)}
  };
  const showRenewBtn=status==='invalid'||(typeof daysLeft==='number'&&daysLeft<=7&&daysLeft>=0);
  return(<>
    <div className="bg-white/[0.04] rounded-xl px-4 py-3">
      <div className="flex items-center justify-between"><span className="text-sm text-gray-400">{t.teacherCert||'老師專屬憑證'}</span><span className={`text-sm font-semibold ${status==='invalid'?'text-red-400':'text-emerald-400'}`}>{status==='checking'?'…':status==='invalid'?(t.credentialInvalid||'無效'):('✓ '+(t.certGot||'本機已領'))}</span></div>
      {expiresAt&&<div className="flex items-center justify-between mt-1"><span className="text-xs text-gray-500">{t.credentialExpiryLabel||'憑證期限'}</span><span className="text-xs text-gray-400">{expiresAt}{reason==='left'?('（'+(t.leftDateLabel||'離職日')+'）'):reason==='expired'?('（'+(t.expiredLabel||'已逾期')+'）'):''}</span></div>}
    </div>
    {showRenewBtn&&<button onClick={()=>setShowRenew(true)} className="w-full py-2.5 rounded-xl bg-amber-600/20 border border-amber-500/30 text-amber-400 text-sm font-semibold active:bg-amber-600/30">{t.renewModalTitle||'憑證展期'}</button>}
    {showRenew&&(<div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center" onClick={()=>setShowRenew(false)}><div className="bg-gray-900 w-full sm:max-w-sm sm:rounded-2xl rounded-t-2xl" onClick={e=>e.stopPropagation()}>
      <div className="p-4 border-b border-white/[0.06] flex items-center justify-between"><h3 className="text-base font-bold text-gray-100">{t.renewModalTitle}</h3><button onClick={()=>setShowRenew(false)} className="text-gray-500 text-sm">✕</button></div>
      <div className="p-4 space-y-4">
        {!ticketSeq?(<>
          <p className="text-sm text-gray-400">{t.renewModalBody}</p>
          {err&&<p className="text-xs text-red-400 text-center">{err}</p>}
          <button onClick={submitRenew} disabled={busy} className="w-full py-3 rounded-xl bg-amber-600 text-white font-bold disabled:opacity-50">{busy?'…':t.submitActivation}</button>
        </>):(<>
          <div className="bg-white/[0.03] rounded-xl p-4 text-center"><p className="text-[11px] text-gray-500 mb-1">{t.ticketInfoTeacher}</p><p className="text-2xl font-bold text-gray-100 mb-3">{code}</p><p className="text-[11px] text-gray-500 mb-1">{t.ticketCode}</p><p className="text-base font-semibold text-amber-400 font-mono tracking-widest select-all">{ticketSeq}</p></div>
          <button onClick={()=>{const base=location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html';const link=buildReqLink(base,ticketSeq);const zhMsg=(T.zh.lineTicketRenewPrefix||'').replace('{code}',code);const isVi=ticketSeq&&ticketSeq[1]==='2';const viMsg=isVi?(T.vi.lineTicketRenewPrefix||'').replace('{code}',code):'';sendTicketFlex('📅 審核通知',zhMsg,link,viMsg)}} className="w-full px-3 py-4 rounded-xl text-base font-bold bg-[#06C755] text-white active:bg-[#05b34c]">{t.ticketSend}</button>
          <button onClick={checkRenew} disabled={cooldown>0||ticketStatus==='checking'} className={`w-full py-3.5 rounded-xl font-bold transition-all ${cooldown>0||ticketStatus==='checking'?'bg-white/[0.06] text-gray-600 cursor-not-allowed':'bg-amber-600 text-white'}`}>{ticketStatus==='checking'?t.ticketChecking:cooldown>0?fmtLog(t.ticketWaitCountdown,[String(cooldown)]):t.ticketCheckBtn}</button>
          {ticketStatus==='pending'&&<p className="text-xs text-gray-500 text-center">{t.ticketPending}</p>}
          {ticketStatus==='approved'&&<p className="text-xs text-emerald-400 text-center font-semibold">{t.ticketApproved}</p>}
          {ticketStatus==='error'&&<p className="text-xs text-red-400 text-center">{t.pwdLoginFail}</p>}
        </>)}
      </div>
    </div></div>)}
  </>);
}
// 新同事用不到「老師專屬憑證/申請認證/領取金鑰」(1.13 已拿掉公司審核):預設隱藏(隱藏不刪,要恢復改 false)。
// 已經領過金鑰的老師(hasMyKey)仍會看到憑證卡,因為金鑰過期時店資內容會被擋,要靠憑證卡的「憑證展期」處理。
const HIDE_CERT_FOR_NEW=true;
function SettingsPage({settings,onUpdate,t,theme,setTheme,onClose,onLogout}){
  const[form,setForm]=useState({...settings});const[gasTest,setGasTest]=useState('');const[keyAdminSec,setKeyAdminSec]=useState('');const[keyGenCode,setKeyGenCode]=useState('');const[keyGenResult,setKeyGenResult]=useState(null);const[claimInput,setClaimInput]=useState('');const[claimMsg,setClaimMsg]=useState('');
  const[saved,setSaved]=useState(false);
  const[subTab,setSubTab]=useState('home');
  useEffect(()=>{try{const s=sessionStorage.getItem('__settingsSub');if(s){setSubTab(s);sessionStorage.removeItem('__settingsSub')}}catch(e){}},[]);
  const devId=getDeviceId();
  const[connMode,setConnMode]=useState(null);
  const[connInput,setConnInput]=useState('');
  const[connStatus,setConnStatus]=useState('');
  const[stores,setStores]=useState([]);
  const[logoutConfirm,setLogoutConfirm]=useState(false);
  const[basicCode,setBasicCode]=useState('');
  const[storeCode,setStoreCode]=useState('');
  const lang=t===T.zh?'zh':'vi';
  useEffect(()=>{loadStores().then(setStores)},[]);
  // 1.13版:LINE登入(從備份區塊搬到這裡,放在語系設定下方),雲端備份還是需要用這個身份存取,往下傳給BackupSection
  const[lineUserId,setLineUserIdState]=useState(()=>getMyLineUserId());
  const[liffBusy,setLiffBusy]=useState(false);
  const[bindChoice,setBindChoice]=useState(()=>{try{return JSON.parse(localStorage.getItem('my-bind-pending')||'null')}catch(_e){return null}});
  const[bindMsg,setBindMsg]=useState('');
  const[unbound,setUnbound]=useState(()=>readUnboundNotice());
  // 開設定頁時檢測:雲端註記的綁定設備不是這個環境→已有新的綁定設備,自動解綁並跳訊息
  useEffect(()=>{
    if(!lineUserId)return;
    let alive=true;
    bindVerify(lineUserId).then(v=>{if(alive&&v==='superseded'){setLineUserIdState('');setBindChoice(null);setUnbound(readUnboundNotice())}}).catch(()=>{});
    return()=>{alive=false};
  },[]);
  const[liffErr,setLiffErr]=useState('');
  // v1.14-077:43 綁定後設定頁未更新——本頁可能在綁定前已掛載,lineUserId state 不重讀;
  // 開頁以 D1 backupBound 校正本機 uid,並聽綁定完成事件即時更新(兩按鈕消失、顯示已綁定)
  useEffect(()=>{
    const apply=(uid)=>{if(uid){setMyLineUserId(uid);setLineUserIdState(uid)}};
    const onBound=(e)=>apply((e&&e.detail&&e.detail.uid)||getMyLineUserId());
    window.addEventListener('mp-line-bound',onBound);
    if(!getMyLineUserId()&&window.__syncLineBoundFromD1)window.__syncLineBoundFromD1().then(r=>{if(r&&r.bound)apply(r.uid||getMyLineUserId())}).catch(()=>{});
    else apply(getMyLineUserId());
    return()=>window.removeEventListener('mp-line-bound',onBound);
  },[]);
  // v1.13-019:加getLineLogoutFlag()判斷——使用者主動登出後,就算LINE內建瀏覽器讓liff.init()靜默重新登入成功,
  // 也不要把這個結果存回本機,否則每次重新打開備份/設定頁(同一個SettingsPage元件,只是subTab不同)都會把剛登出的狀態復原。
  // 這個旗標只有使用者自己按「使用LINE登入」才會清掉(doLineLogin),代表這是他主動要重新登入,不是被動靜默復原
  useEffect(()=>{
    if(lineUserId)return;
    if(getLineLogoutFlag())return;
    // v1.14-083:已被其他環境換綁時,靜默偵測不可復原 uid 更不可搶綁;
    // 只有使用者自己按登入(doLineLogin 設 my-line-login-manual)才算主動
    let manual=false;
    try{manual=sessionStorage.getItem('my-line-login-manual')==='1'||/[?&]lineBind=1/.test(location.search);
      if(manual)sessionStorage.removeItem('my-line-login-manual');
      if(!manual&&localStorage.getItem('my-bind-superseded'))return;
    }catch(_e){}
    if(typeof liff==='undefined')return;
    (async()=>{
      try{
        await liff.init({liffId:INDEX_LIFF_ID});
        if(liff.isLoggedIn()){
          const profile=await liff.getProfile();
          if(profile&&profile.userId){
            saveLineProfile(profile,manual);
          }
        }
      }catch(_e){}
    })();
  },[]);
  // v1.13-072:LINE 登入按鈕改成「先看環境再決定」——
  //  (1) liff.init 後已是登入狀態(在 LINE 用 LIFF 網址開、或這個瀏覽器之前登入過):直接 getProfile 取 userId,不登出、不跳轉
  //  (2) 在 LINE 內建瀏覽器、但不是用 LIFF 網址開的(例如貼連結點開):這種情況 LINE 不會帶身分,硬走 liff.login 會跳到 access.line.me 並出現「400 Bad Request」;
  //      改導去 LIFF 正式網址(liff.line.me/…?lineBind=1),LINE 會自動帶入身分,回來後自動開設定頁並存下 userId
  //  (3) 外部瀏覽器(Safari/Chrome):維持原本 liff.login 導去 LINE 登入頁
  const saveLineProfile=(profile,manual)=>{
    const isNew=getMyLineUserId()!==profile.userId; // 同一個 userId 重複靜默偵測:不用再同步(每日備份會處理)
    setMyLineUserId(profile.userId);setLineUserIdState(profile.userId);
    // v1.14-083:靜默偵測(單純開頁)不搶綁設備註記;主動登入/認證才 claim,同 uid 也要換綁
    if(!manual)return;
    if(!isNew){(async()=>{try{await bindClaimNow(profile.userId)}catch(_e){}setUnbound(null);clearUnboundNotice()})();return}
    (async()=>{
      try{await bindClaimNow(profile.userId)}catch(_e){} // 註記「最後綁定的設備」=這個環境;其他環境之後檢測到會自動解綁
      setUnbound(null);clearUnboundNotice();
      const res=await bindSyncCloud(profile.userId,settings);
      if(res.status==='restored'){setBindMsg('✓ 已從雲端備份還原（'+(res.year||'')+' 年・'+(res.updatedAt||'')+'），即將重新整理');setTimeout(()=>location.reload(),1500)}
      else if(res.status==='choose')setBindChoice(res.pend);
    })();
  };
  const bindUseCloud=async()=>{
    setBindMsg('還原中…');
    try{const f=await gasBackupFetch(lineUserId);if(f&&f.ok){const parsed=parsePersonalBackup(JSON.parse(f.jsonData));if(parsed.ok){restorePersonalBackup(parsed);try{localStorage.removeItem('my-bind-pending')}catch(_e){}setBindChoice(null);setBindMsg('✓ 已用雲端備份還原，即將重新整理');setTimeout(()=>location.reload(),1200);return}}}catch(_e){}
    setBindMsg('還原失敗，請稍後再試');
  };
  const bindUseLocal=async()=>{
    setBindMsg('上傳中…');
    try{const y=settings.year||bizParts().y;const obj=makePersonalBackup(settings.code,y);const pj=JSON.stringify({store:settings.store||'',gender:settings.gender||'',shift:settings.shift||'',workStart:settings.workStart||'',workEnd:settings.workEnd||''});const r=await gasBackupSubmit(lineUserId,settings.code,y,JSON.stringify(obj),pj);if(r&&r.ok){try{localStorage.removeItem('my-bind-pending')}catch(_e){}setBindChoice(null);setBindMsg('✓ 已用本機資料覆蓋雲端備份');return}}catch(_e){}
    setBindMsg('上傳失敗，請稍後再試');
  };
  const bindLater=()=>{setBindMsg('已先不處理：在你選擇前不會自動備份');};
  const doLineLogin=async()=>{
    if(typeof liff==='undefined'){setLiffErr(t.liffSdkFail||'LINE SDK載入失敗，請檢查網路');return}
    setLiffBusy(true);setLiffErr('');
    clearLineLogoutFlag(); // 使用者主動要登入,解除登出旗標,允許導轉回來後的靜默偵測正常運作
    try{sessionStorage.setItem('my-line-login-manual','1')}catch(_e){} // 導轉回來算主動登入,可換綁設備
    try{
      await liff.init({liffId:INDEX_LIFF_ID});
      const inLineApp=/Line\//i.test(navigator.userAgent||'');
      const inLiff=!!(liff.isInClient&&liff.isInClient());
      if(liff.isLoggedIn()){
        try{const profile=await liff.getProfile();if(profile&&profile.userId){saveLineProfile(profile,true);setLiffBusy(false);return}}
        catch(_e){liff.logout()} // 有登入狀態卻拿不到 profile(舊 token 缺權限):清掉再重登(§26)
      }
      if(inLineApp&&!inLiff){location.href='https://liff.line.me/'+INDEX_LIFF_ID+'?lineBind=1';return}
      // PWA/CF 網址不在 LIFF endpoint 下，redirectUri 帶目前網址會被 LINE 回 404；
      // 只在 endpoint 路徑下用目前網址，否則回 endpoint（或改用下方主動式認證，不跳轉）
      const curUrl=location.origin+location.pathname;
      const cleanUrl=curUrl.indexOf('https://john7t.github.io/massage-pay/')===0?curUrl:'https://john7t.github.io/massage-pay/index.html';
      liff.login({redirectUri:cleanUrl});
    }catch(e){setLiffBusy(false);setLiffErr(String(e))}
  };
  const[activeBusy,setActiveBusy]=useState(false);
  const doActiveAuth=()=>{
    if(lineUserId||activeBusy)return;
    if(!window.__settingsActiveAuth){setLiffErr(lang==='zh'?'主動式認證載入中，請稍後再試':'Đang tải, vui lòng thử lại');return}
    setActiveBusy(true);setLiffErr('');clearLineLogoutFlag();
    window.__settingsActiveAuth(lang,(r)=>{
      setActiveBusy(false);
      if(r&&r.ok){const uid=r.uid||getMyLineUserId();if(uid)saveLineProfile({userId:uid},true);else setBindMsg(lang==='zh'?'✓ 主動式認證完成，已上傳備份':'✓ Xác thực hoàn tất, đã sao lưu')}
      else setLiffErr((r&&r.message)||(lang==='zh'?'主動式認證失敗，請再試一次':'Xác thực thất bại'));
    });
  };
  const doLineLogout=()=>{
    try{if(typeof liff!=='undefined'&&liff.isLoggedIn())liff.logout()}catch(_e){}
    clearMyLineUserId();setLineUserIdState('');
    setLineLogoutFlag(); // 標記「使用者主動登出」,擋住掛載時的靜默重新登入偵測,不然LINE內建瀏覽器幾乎會立刻把登入狀態復原
  };
  const upd=(patch)=>{const ns={...form,...patch};setForm(ns);onUpdate({...ns,lastSyncBasic:settings.lastSyncBasic,lastSyncStore:settings.lastSyncStore})};
  const[goAuthChecking,setGoAuthChecking]=useState(false);
  const goAuth=async()=>{
    if(goAuthChecking)return;setGoAuthChecking(true);
    let hasPerm=false;
    try{const sup=LS.get('supervisor-'+settings.code);if(sup&&sup.status==='approved')hasPerm=true}catch(_e){}
    if(!hasPerm){try{const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(),4000);const res=await fetch('./admin.cfg',{cache:'no-store',signal:ctrl.signal});clearTimeout(timer);if(res.ok){const text=(await res.text()).trim();const lines=text.split('\n').map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));const myHash=adminHash(settings.code);hasPerm=lines.some(l=>{const parts=l.split(':');const h=parts.length>=2?parts[parts.length-1]:parts[0];return h===myHash})}}catch(_e){}}
    location.href='./auth.html#lang='+(settings.lang||'zh')+(hasPerm?'&auto=1':'');
  };
  const fld=(label,key,opt)=>(<div><label className="text-xs text-gray-400 mb-1 block">{label}{opt&&<span className="text-[10px] text-gray-600 ml-1">({t.optional})</span>}</label><input value={form[key]||''} onChange={e=>upd({[key]:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/></div>);
  const Construction=()=>(<div className="flex flex-col items-center justify-center py-20 text-center"><svg className="w-12 h-12 text-gray-600 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/></svg><p className="text-sm text-gray-500">{t.underConstruction}</p></div>);
  // 產生申請碼:把欄位加密,標記變動
  const isBound=()=>{try{return localStorage.getItem('uuid-bound-'+settings.code)==='1'}catch(_e){return false}};
  const[reqErr,setReqErr]=useState('');
  // 必填檢核:* 欄位
  const checkRequired=(cat,fields)=>{const miss=[];if(cat==='basic'){if(!fields.gender)miss.push(t.gender);if(!fields.addrCity)miss.push(t.city);if(!fields.addrDist)miss.push(t.district);}else if(cat==='store'){if(!fields.shift)miss.push(t.shift);if(!fields.workStart)miss.push(t.workStart);if(!fields.workEnd)miss.push(t.workEnd);if(!fields.preg)miss.push(t.pregClient);if(!fields.oil)miss.push(t.oilLabel)}return miss};
  const genCode=(cat,fields,setter)=>{const miss=checkRequired(cat,fields);if(miss.length){setReqErr(t.reqMissing+'：'+miss.join('、'));setter('');setTimeout(()=>setReqErr(''),4000);return}setReqErr('');try{const enc=genReqCode(cat,settings.code,devId,fields,isBound());setter(enc)}catch(e){setter('')}};
  // 貼確認碼:驗證通過→更新本機快照(清未確認)+若確認碼大寫設已綁定
  const[confirmInput,setConfirmInput]=useState('');
  const[confirmMsg,setConfirmMsg]=useState('');
  const applyConfirm=async(cat,fields,snapKey)=>{const ok=verifyConfirmCode(confirmInput,cat,settings.code,fields);if(ok){const snap={...fields};if(cat==='store'){snap.storeSel=form.storeSel||'';}const nowIso=new Date().toISOString();const syncKey=cat==='store'?'lastSyncStore':'lastSyncBasic';let ns={...settings,...form,[snapKey]:snap,[syncKey]:nowIso};
    // #9:確認碼通過後,主動讀 staff.json 找自己編號,把雲端有的欄位寫回本機(以雲端為準)
    try{const staff=await readStaff({});if(Array.isArray(staff)&&staff.length){const me=staff.find(s=>String(s.code)===String(settings.code));if(me){const merge={};['nameZh','nameVi','phone','email','storeSel','shift','permitNo','permitExpiry','permitDate','permitOrg'].forEach(k=>{if(me[k]!==undefined&&me[k]!==''&&me[k]!==null)merge[k]=me[k]});ns={...ns,...merge}}}}catch(_e){}
    onUpdate(ns);setForm(f=>({...f,lastSyncBasic:ns.lastSyncBasic,lastSyncStore:ns.lastSyncStore}));if(confirmCodeIsBound(confirmInput)){try{localStorage.setItem('uuid-bound-'+settings.code,'1')}catch(_e){}}setConfirmMsg('ok');setConfirmInput('');setTimeout(()=>setConfirmMsg(''),3000)}else{setConfirmMsg('fail');setTimeout(()=>setConfirmMsg(''),3000)}};
  const onWorkStartChange=(hh)=>{let patch={workStart:hh};if(hh!==''){const h=Number(hh);const eh=(h+12)%24;patch.workEnd=String(eh).padStart(2,'0')+':00';}upd(patch)};
  // 上工預設現在小時(僅未設過時)
  useEffect(()=>{if(!form.workStart&&!settings.workStart){const nowH=new Date().getHours();const eh=(nowH+12)%24;upd({workStart:String(nowH).padStart(2,'0')+':00',workEnd:String(eh).padStart(2,'0')+':00'})}},[]);
  // 前次主管確認值快照(只有確認過才有,新老師沒有→不顯示紅字)
  const confirmedP=settings.confirmedProfile||null;
  const confirmedS=settings.confirmedStore||null;
  // 是否為主管(有連線能力):主管改了直接存,不需確認流程,不亮❗
  const isSupervisor=useMemo(()=>{const gh=getGHConfig();return!!(gh&&gh.token)},[]);
  // 基資/店資是否有未確認變動(主管除外)
  const profileFields=['gender','nameZh','nameVi','phone','email','addrCity','addrDist','addrDetail','school','major','schoolType','permitNo','permitDate','permitExpiry','permitOrg'];
  const storeFields=['storeSel','shift','workStart','workEnd','workNote','unitPrice','preg','oil','techMentor','lockerNo'];
  const hasChg=(snapshot,fields,src)=>{if(isSupervisor)return false;if(!snapshot)return fields.some(k=>{const v=src[k];return v!==undefined&&v!==''&&v!==null});return fields.some(k=>(snapshot[k]||'')!==((src[k]!==undefined?src[k]:'')||''))};
  const basicChanged=hasChg(confirmedP,profileFields,form);
  const storeChanged=hasChg(confirmedS,storeFields,form);
  const anyChanged=basicChanged||storeChanged;
  // 工作證到期提醒:到期前30天內或已過期
  const permitExpiring=(()=>{if(!form.permitExpiry)return false;const exp=new Date(form.permitExpiry);const now=new Date();const days=(exp-now)/86400000;return days<=30})();
  const prevHint=(snapshot,key,curVal)=>{
    // 優先比對 staff 現值(公司登記),不一致顯示紅字
    const sv=settings.staffValues&&settings.staffValues[key];
    if(sv!==undefined&&sv!==null&&sv!==''){
      if(String(sv)!==String(curVal||''))return<p className="text-[11px] text-red-400 mt-1">{t.staffValueHint}：{String(sv)}</p>;
      return null;
    }
    // 無 staff 值時,退回比對上次確認快照
    if(!snapshot||!(key in snapshot))return null;const prev=snapshot[key];if((prev||'')===(curVal||''))return null;return<p className="text-[11px] text-red-400 mt-1">{t.prevConfirmed}：{prev||'—'}</p>};
  const fldP=(label,key,opt,snapshot)=>(<div><label className="text-xs text-gray-400 mb-1 block">{label}{opt&&<span className="text-[10px] text-gray-600 ml-1">({t.optional})</span>}</label><input value={form[key]||''} onChange={e=>upd({[key]:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/>{prevHint(snapshot,key,form[key])}</div>);
  const Tgl=(on,fn)=>(<button onClick={fn} className={`w-[51px] h-[31px] rounded-full flex items-center px-0.5 flex-shrink-0 ${on?'bg-amber-600 justify-end':'bg-white/[0.12] justify-start'}`}><span className="w-[27px] h-[27px] rounded-full bg-white block shadow"></span></button>);
  const sheetHeight=(subTab==='home'||subTab==='notice'||subTab==='acupoint')?80:50;
  return(
    <BottomSheetModal heightPct={sheetHeight} onClose={onClose}>
    <div className="flex h-full fi">
      <div className="flex-1 w-full overflow-y-auto p-4 pb-8 space-y-5 min-w-0">
      {subTab==='home'&&(<div className="space-y-5 fi -mt-4">
        {/* v1.13-146:設定首頁改 iOS/LINE 風格分組清單(外觀/帳號與備份/首頁/資料與隱私);年份加減隱藏不刪(首頁與月份明細已可切年) */}
        {false&&(<div>        <div><label className="text-xs text-gray-400 mb-1 block">{t.year}</label>
          <div className="flex items-center gap-3"><button onClick={()=>upd({year:form.year-1})} className="w-12 h-12 rounded-xl bg-white/[0.04] text-gray-300 text-2xl active:bg-white/[0.08]">−</button><span className="text-2xl font-bold text-gray-100 flex-1 text-center tabular-nums">{form.year}</span><button onClick={()=>upd({year:form.year+1})} className="w-12 h-12 rounded-xl bg-white/[0.04] text-gray-300 text-2xl active:bg-white/[0.08]">+</button></div>
        </div></div>)}
        <div className="text-[13px] font-semibold text-gray-400 px-1 -mb-3">{lang==='zh'?'外觀':'Giao diện'}</div>
        <div className="bg-white/[0.04] border border-white/[0.06] rounded-2xl overflow-hidden divide-y divide-white/[0.06]">
          <div className="flex items-center gap-3 min-h-[52px] px-4"><span className="text-base text-gray-200">{t.language}</span>
            <div className="ml-auto flex bg-white/[0.06] rounded-lg p-0.5">{[['zh','中文'],['vi','Tiếng Việt']].map(([c,l])=>(<button key={c} onClick={()=>upd({lang:c})} className={`px-3.5 min-h-[36px] rounded-md text-sm font-semibold ${form.lang===c?'bg-amber-600 text-white':'text-gray-400'}`}>{l}</button>))}</div></div>
          <div className="px-4 py-3"><div className="flex items-center justify-between mb-2"><span className="text-base text-gray-200">{t.theme}</span><span className="text-sm text-gray-500">{(window.__appUi||'card')==='classic'?(lang==='zh'?'經典(白色)':'Cổ điển'):(lang==='zh'?'卡片(粉紅)':'Thẻ (hồng)')}</span></div>
            <div className="flex gap-2.5">{[['card',lang==='zh'?'卡片(粉紅)':'Thẻ (hồng)','linear-gradient(165deg,#ffc6de,#ffffff)'],['classic',lang==='zh'?'經典(白色)':'Cổ điển','#ffffff']].map(([k,l,c])=>(<button key={k} onClick={()=>{if((window.__appUi||'card')===k)return;try{localStorage.setItem('app-ui',k)}catch(_e){}location.reload();}} className={`flex-1 h-12 rounded-xl border text-sm font-semibold text-gray-800 ${(window.__appUi||'card')===k?'border-amber-500 ring-2 ring-amber-500':'border-white/[0.2]'}`} style={{background:c}}>{l}</button>))}</div>
            <p className="text-xs text-gray-500 mt-2">{lang==='zh'?'切換後會重新載入頁面,資料不受影響。':'Trang sẽ tải lại sau khi đổi, dữ liệu không đổi.'}</p></div>
        </div>
        <div className="text-[13px] font-semibold text-gray-400 px-1 -mb-3">{lang==='zh'?'帳號與備份':'Tài khoản & sao lưu'}</div>
        <div className="bg-white/[0.04] border border-white/[0.06] rounded-2xl overflow-hidden divide-y divide-white/[0.06]">
          <div onClick={()=>{if(!lineUserId&&!liffBusy)doLineLogin()}} className={`flex items-center gap-3 min-h-[60px] px-4 py-2 ${lineUserId?'':'cursor-pointer active:bg-white/[0.04]'}`}>
            <span className="w-9 h-9 rounded-lg flex-shrink-0 flex items-center justify-center text-[11px] font-extrabold text-white" style={{background:'#06C755'}}>LINE</span>
            <div className="flex-1 min-w-0"><p className="text-base text-gray-100">{t.lineLoginTitle||'LINE 登入'}</p><p className="text-xs text-gray-500">{lineUserId?(t.lineLoginBoundDesc||'已綁定LINE帳號，雲端備份會用這個身份存取。'):(lang==='zh'?'雲端備份、換手機找回資料需要':'Cần cho sao lưu và khôi phục khi đổi máy')}</p></div>
            {lineUserId?<span className="text-sm font-semibold text-emerald-400">✓ {t.lineLoginBoundLabel||'已綁定'}</span>:<span className="text-sm font-semibold text-orange-400">{liffBusy?(t.liffLoggingIn||'登入中…'):(t.lineLoginBtn||'使用LINE登入')} ›</span>}
          </div>
          {!lineUserId&&(<div onClick={doActiveAuth} className={`flex items-center gap-3 min-h-[60px] px-4 py-2 ${activeBusy?'':'cursor-pointer active:bg-white/[0.04]'}`}>
            <span className="w-9 h-9 rounded-lg flex-shrink-0 flex items-center justify-center text-[11px] font-extrabold text-white" style={{background:'#0b84c6'}}>認證</span>
            <div className="flex-1 min-w-0"><p className="text-base text-gray-100">{lang==='zh'?'主動式認證登入':'Đăng nhập xác thực chủ động'}</p><p className="text-xs text-gray-500">{lang==='zh'?'LINE 登入跳 404 時用這個：複製綁定碼貼到官方帳號':'Dán mã liên kết vào tài khoản chính thức'}</p></div>
            <span className="text-sm font-semibold text-orange-400">{activeBusy?(lang==='zh'?'認證中…':'Đang xác thực…'):(lang==='zh'?'開始認證':'Bắt đầu')} ›</span>
          </div>)}
          {liffErr&&<p className="text-xs text-red-400 px-4 py-2">{liffErr}</p>}
        </div>
        {unbound&&!lineUserId&&(<div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 fi">
          <p className="text-base font-semibold text-amber-300">已有新的綁定設備</p>
          <p className="text-sm text-gray-300 leading-relaxed">這個 LINE 帳號已在另一個環境{unbound.env?'（'+unbound.env+'）':''}重新綁定{unbound.at?'，時間 '+unbound.at:''}。為避免資料互相覆蓋，這個環境已自動解除 LINE 綁定，不會再自動備份。需要在這裡使用時，可以重新按「使用LINE登入」（會取代另一個環境的綁定）。</p>
          <button onClick={()=>{clearUnboundNotice();setUnbound(null)}} className="w-full min-h-[44px] rounded-xl bg-white/[0.08] border border-white/[0.1] text-gray-100 font-semibold active:opacity-80">知道了</button>
        </div>)}
        {lineUserId&&bindChoice&&(<div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 fi">
          <p className="text-base font-semibold text-amber-300">發現雲端上有備份</p>
          <p className="text-sm text-gray-300 leading-relaxed">備份檔日期時間：<b className="text-gray-100">{bindChoice.updatedAt||'—'}</b>（{bindChoice.year||''} 年）。{bindChoice.cloudOnly?'這裡目前沒有記錄，要還原雲端上的備份嗎？':'這裡也有記錄，為避免互相覆蓋，請選擇要用哪一份。'}選擇之前不會自動備份。</p>
          <div className="grid grid-cols-1 gap-2">
            <button onClick={bindUseCloud} className="min-h-[48px] rounded-xl bg-emerald-600 text-white font-semibold active:opacity-80">{bindChoice.cloudOnly?'還原雲端備份':'用雲端備份還原（取代這裡的記錄）'}</button>
            {!bindChoice.cloudOnly&&<button onClick={bindUseLocal} className="min-h-[48px] rounded-xl bg-white/[0.08] border border-white/[0.1] text-gray-100 font-semibold active:opacity-80">用這裡的記錄覆蓋雲端</button>}
            <button onClick={bindLater} className="min-h-[44px] rounded-xl text-sm text-gray-400">{bindChoice.cloudOnly?'先不還原':'先不處理'}</button>
          </div>
          {bindMsg&&<p className="text-sm text-center text-amber-200">{bindMsg}</p>}
        </div>)}
        {lineUserId&&!bindChoice&&bindMsg&&<p className="text-sm text-center text-emerald-400">{bindMsg}</p>}
        {!lineUserId&&<p className="text-xs text-gray-500 px-2 -mt-3 leading-relaxed">{t.lineLoginDesc||'請先用LINE登入——這樣才能使用雲端備份，且能確保換手機或忘記密碼時，用LINE身份就能安全找回資料。'}</p>}
        {!HIDE_COMPANY_FEATURES&&<div className="space-y-2"><label className="text-xs text-gray-400 mb-1 block">{t.lockPwdSectionTitle}</label>
          <label className="flex items-center gap-2 bg-white/[0.04] rounded-xl px-4 py-3 cursor-pointer"><input type="checkbox" checked={!!form.disableHomePwd} onChange={e=>upd({disableHomePwd:e.target.checked})} className="w-4 h-4 rounded accent-amber-500"/><span className="text-sm text-gray-300">{t.disableHomePwdLabel}</span></label>
          <div className="bg-white/[0.04] rounded-xl px-4 py-3"><label className="text-xs text-gray-500 block mb-1.5">{t.lockAutoTimeLabel}</label><div className="flex items-center gap-2"><select value={[5,10,20,30,40,50,60,120].includes(form.lockAutoTime)?form.lockAutoTime:60} onChange={e=>upd({lockAutoTime:parseInt(e.target.value,10)})} className="bg-white/[0.06] border border-white/[0.08] rounded-lg px-2 py-1.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500">{[5,10,20,30,40,50,60,120].map(v=>(<option key={v} value={v}>{v}</option>))}</select><span className="text-xs text-gray-500">{t.lockAutoTimeHint}</span></div></div>
        </div>}
        {window.WgPanel&&(<><div className="text-[13px] font-semibold text-gray-400 px-1 -mb-3">{lang==='zh'?'小工具(測試)':'Widget (thử)'}</div><window.WgPanel code={settings.code}/></>)}
        <div className="text-[13px] font-semibold text-gray-400 px-1 -mb-3">{lang==='zh'?'首頁':'Trang chủ'}</div>
        <div className="bg-white/[0.04] border border-white/[0.06] rounded-2xl overflow-hidden divide-y divide-white/[0.06]">
          <div className="flex items-center justify-between gap-3 min-h-[52px] px-4"><span className="text-base text-gray-200">{t.homeLayoutA}</span>{Tgl(form.homeShowA!==false,()=>upd({homeShowA:form.homeShowA===false}))}</div>
          <div className="flex items-center justify-between gap-3 min-h-[52px] px-4"><span className="text-base text-gray-200">{t.homeLayoutB}</span>{Tgl(form.homeShowB!==false,()=>upd({homeShowB:form.homeShowB===false}))}</div>
          <div className="flex items-center justify-between gap-3 min-h-[52px] px-4"><span className="text-base text-gray-200">{t.homeLayoutC}</span>{Tgl(form.homeShowC===true,()=>upd({homeShowC:form.homeShowC!==true}))}</div>
          <div className="flex items-center justify-between gap-3 min-h-[52px] px-4"><span className="text-base text-gray-200">{t.bizCutoffLabel}</span><input type="time" value={form.bizCutoff||'06:30'} onChange={e=>upd({bizCutoff:e.target.value})} className="bg-white/[0.06] border border-white/[0.08] rounded-lg px-2.5 min-h-[40px] text-base text-gray-100 focus:outline-none focus:border-amber-500"/></div>
        </div>
        <p className="text-xs text-gray-500 px-2 -mt-3 leading-relaxed">{t.homeLayoutHint}</p>
        <details className="-mt-3 px-2"><summary className="text-xs text-amber-400 min-h-[32px] flex items-center cursor-pointer">{lang==='zh'?'換日時間說明':'Giải thích giờ chuyển ngày'}</summary><p className="text-xs text-gray-500 leading-relaxed pb-1">{t.bizCutoffHint}</p></details>
        {(()=>{const ghLocal=getGHConfig();const hasConn=!!(ghLocal&&ghLocal.token);return(
          <div className="space-y-2">
            {(!HIDE_CERT_FOR_NEW||hasMyKey(settings.code))&&<CredentialCard t={t} settings={settings}/>}
            {!HIDE_CERT_FOR_NEW&&!hasConn&&!connMode&&(<button onClick={()=>setConnMode('apply')} className="w-full py-2.5 rounded-xl bg-amber-600/20 border border-amber-500/30 text-amber-400 text-sm font-semibold active:bg-amber-600/30">{t.connApply}</button>)}
            {connMode==='apply'&&(<div className="space-y-3 fi">
              <div className="flex justify-center"><div className="bg-white p-2.5 rounded-xl"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(settings.code+':'+devId)}`} alt="QR" className="w-40 h-40"/></div></div>
              <p className="text-[10px] text-gray-600 text-center font-mono select-all break-all">{settings.code}:{devId}</p><button onClick={()=>{const link=buildReqLink(location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html',genConnReq(settings.code,devId));sendTicketFlex('🔗 連線申請',t.lineConnReqPrefix,link,settings.lang==='vi'?T.vi.lineConnReqPrefix:'')}} className="w-full py-2.5 rounded-xl text-white text-sm font-bold bg-[#06C755] active:bg-[#05b34c]">{t.sendViaLine}</button>
              <div><label className="text-xs text-gray-500 mb-1 block">{t.connCode}</label><textarea value={connInput} onChange={e=>setConnInput(e.target.value)} rows={2} placeholder={t.connInput} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono focus:outline-none focus:border-amber-500 resize-none"/></div>
              <div className="flex gap-2"><button onClick={()=>{setConnMode(null);setConnInput('');setConnStatus('')}} className="flex-1 py-2.5 bg-white/[0.04] rounded-xl text-gray-500 text-sm">{t.cancel}</button><button onClick={()=>{const ghCfg=verifyActToken(connInput.trim(),settings.code,devId);if(ghCfg){saveGHConfigLocal(ghCfg);setConnStatus(t.connOk);setConnMode(null);setConnInput('')}else{setConnStatus(t.connFail)}}} className="flex-1 py-2.5 bg-amber-600 rounded-xl text-white text-sm font-bold">{t.confirm}</button></div>
              {connStatus&&<p className={`text-xs text-center ${connStatus.includes('✓')?'text-emerald-400':'text-red-400'}`}>{connStatus}</p>}
            </div>)}
          </div>
        )})()}
        {(()=>{const gh=getGHConfig();if(!(gh&&gh.token))return null;return(<div className="space-y-2 bg-white/[0.02] border border-emerald-500/20 rounded-xl p-3"><label className="text-xs text-emerald-400 font-semibold mb-1 block">{t.gasSettingTitle}</label><input value={form.gasUrl||''} onChange={e=>upd({gasUrl:e.target.value})} placeholder="https://script.google.com/.../exec" className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"/><button onClick={async()=>{if(form.gasUrl)setGasUrl(form.gasUrl);setGasTest('...');try{const r=await gasCall('ping',{});setGasTest(r&&r.ok?'ok':'fail')}catch(_e){setGasTest('fail')}setTimeout(()=>setGasTest(''),3000)}} className="w-full py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold active:bg-emerald-700">{gasTest==='...'?t.gasTesting:gasTest==='ok'?'✓ '+t.gasTestOk:gasTest==='fail'?'✗ '+t.gasTestFail:t.gasTestBtn}</button><p className="text-[11px] text-gray-500">{t.gasSettingHint}</p></div>)})()}
        {(()=>{const gh=getGHConfig();if(!(gh&&gh.token)||!getGasUrl())return null;return(<div className="space-y-2 bg-white/[0.02] border border-emerald-500/20 rounded-xl p-3"><label className="text-xs text-emerald-400 font-semibold block">{t.keyGenTitle}</label><input value={keyAdminSec} onChange={e=>setKeyAdminSec(e.target.value)} type="password" placeholder={t.keyAdminSecPh} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"/><input value={keyGenCode} onChange={e=>setKeyGenCode(e.target.value)} placeholder={t.keyGenCodePh} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-emerald-500"/><button onClick={async()=>{if(!keyGenCode.trim()||!keyAdminSec.trim())return;setKeyGenResult({loading:true});const r=await issueKey(keyGenCode.trim(),keyAdminSec.trim());setKeyGenResult(r)}} className="w-full py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold active:bg-emerald-700">{keyGenResult&&keyGenResult.loading?t.gasTesting:t.keyGenBtn}</button>{keyGenResult&&!keyGenResult.loading&&(keyGenResult.ok?(<div className="bg-emerald-500/10 rounded-lg p-2.5 space-y-1"><p className="text-[11px] text-gray-400">{t.keyClaimCode}：</p><p className="text-sm text-emerald-400 font-mono font-bold break-all select-all">{keyGenResult.claim}</p><p className="text-[10px] text-gray-500">{t.keyClaimHint}</p></div>):(<p className="text-[11px] text-red-400">✗ {keyGenResult.error||t.gasTestFail}</p>))}</div>)})()}
        {!HIDE_CERT_FOR_NEW&&settings.code&&getGasUrl()&&!hasMyKey(settings.code)&&(<div className="space-y-2 bg-white/[0.02] border border-amber-500/20 rounded-xl p-3"><label className="text-xs text-amber-400 font-semibold block">{t.keyClaimTitle}</label><input value={claimInput} onChange={e=>setClaimInput(e.target.value.toUpperCase())} placeholder={t.keyClaimPh} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono text-center focus:outline-none focus:border-amber-500"/><button onClick={async()=>{if(!claimInput.trim())return;setClaimMsg('...');const r=await claimMyKey(settings.code,claimInput.trim());setClaimMsg(r.ok?'ok':'fail');if(r.ok)setTimeout(()=>setClaimMsg(''),2000)}} className="w-full py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold active:bg-amber-700">{claimMsg==='...'?t.gasTesting:claimMsg==='ok'?'✓ '+t.keyClaimOk:claimMsg==='fail'?'✗ '+t.keyClaimFail:t.keyClaimBtn}</button><p className="text-[11px] text-gray-500">{t.keyClaimTeacherHint}</p></div>)}
        <details className="bg-white/[0.04] border border-white/[0.06] rounded-2xl overflow-hidden">
          <summary className="flex items-center justify-between min-h-[52px] px-4 cursor-pointer text-base text-gray-200 list-none"><span>{t.privacyTitle}</span><span className="text-gray-500">›</span></summary>
          <div className="px-4 pb-3 space-y-2">
          <p className="text-[13px] text-gray-400 leading-relaxed">{t.privacyBody}</p>
          <p className="text-[13px] text-gray-400 leading-relaxed">{t.browserNote}</p>
          <p className="text-[13px] text-gray-400 leading-relaxed">{t.myBookingNote}</p>
          <p className="text-[13px] text-red-400 leading-relaxed">{t.backupReminder}</p>
          </div>
        </details>
        {/* v1.13-014:拿掉獨立的「LINE登出/換帳號」按鈕(一般使用者沒有真實用途——LINE內建瀏覽器裡本來就不可能換帳號,
            非內建瀏覽器也沒有需要切換LINE帳號的情境,唯一用得到的只有開發排查畫面),改成併入下面這顆既有的「登出／切換帳號」
            (換老師編號用):換帳號代表這台裝置接下來要給別人用,理當也一併清掉前一位的LINE綁定跟自動備份旗標,不然新的人進來
            後舊的LINE身份還留在本機,容易搞混備份對象。doLineLogout本身保留(隱藏不刪除),這裡直接呼叫 */}
        {onLogout&&(<div className="pt-2 border-t border-white/[0.06]">
          <button onClick={()=>{if(logoutConfirm){doLineLogout();onLogout()}else{setLogoutConfirm(true);setTimeout(()=>setLogoutConfirm(false),3000)}}} className={`w-full min-h-[52px] rounded-2xl border border-white/[0.06] text-base font-semibold ${logoutConfirm?'bg-red-600 text-white':'bg-white/[0.04] text-red-400'}`}>{logoutConfirm?t.logoutConfirmBtn:t.logoutBtn}</button>
          <p className="text-xs text-gray-500 text-center mt-2">{t.logoutHint}</p>
        </div>)}
      </div>)}

      {subTab==='basic'&&(<div className="space-y-4 fi">
        <h2 className="text-lg font-bold text-gray-100">{t.secBasic}</h2>
        {basicChanged&&<div className="bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5"><p className="text-xs text-red-400">❗ {t.needConfirm}</p></div>}
        {permitExpiring&&<div className="bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5"><p className="text-xs text-red-400">❗ {t.permitExpiringSoon}{form.permitExpiry?'：'+form.permitExpiry:''}</p></div>}
        <div><label className="text-xs text-gray-400 mb-1 block">{t.teacherCode}</label><div className="bg-white/[0.04] rounded-xl px-3 py-2.5 text-base text-gray-300 font-mono">{settings.code}</div></div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.gender}<span className="text-red-400 ml-0.5">*</span></label>
          <div className="grid grid-cols-2 gap-2">{[['M',t.genderM],['F',t.genderF]].map(([g,l])=>(<button key={g} onClick={()=>upd({gender:g})} className={`py-2.5 rounded-xl text-sm font-semibold ${form.gender===g?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{l}</button>))}</div>
        </div>
        {fldP(t.nameZh,'nameZh',false,confirmedP)}
        {fldP(t.nameVi,'nameVi',false,confirmedP)}
        <div><label className="text-xs text-gray-400 mb-1 block">{t.phone2}</label><input value={form.phone||''} onChange={e=>{let v=e.target.value.split('').filter(ch=>ch>='0'&&ch<='9').join('').slice(0,10);if(v.length>7)v=v.slice(0,4)+'-'+v.slice(4,7)+'-'+v.slice(7);else if(v.length>4)v=v.slice(0,4)+'-'+v.slice(4);upd({phone:v})}} inputMode="tel" placeholder="09xx-xxx-xxx" className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/>{prevHint(confirmedP,'phone',form.phone)}</div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.email}</label><input value={form.email||''} onChange={e=>upd({email:e.target.value})} inputMode="email" placeholder="example@mail.com" className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/>{prevHint(confirmedP,'email',form.email)}</div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.address}</label>
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-[10px] text-gray-400 mb-0.5 block">{t.city}<span className="text-red-400">*</span></span><select value={form.addrCity||''} onChange={e=>upd({addrCity:e.target.value,addrDist:''})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-2 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-amber-500"><option value="">{t.selectCity}</option>{Object.keys(TW_REGIONS).map(c=><option key={c} value={c}>{c}</option>)}</select></div>
            <div><span className="text-[10px] text-gray-400 mb-0.5 block">{t.district}<span className="text-red-400">*</span></span>{form.addrCity&&TW_REGIONS[form.addrCity]&&TW_REGIONS[form.addrCity].length>0?(<select value={form.addrDist||''} onChange={e=>upd({addrDist:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-2 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-amber-500"><option value="">{t.selectDist}</option>{TW_REGIONS[form.addrCity].map(d=><option key={d} value={d}>{d}</option>)}</select>):(<input value={form.addrDist||''} onChange={e=>upd({addrDist:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-2 py-2.5 text-xs text-gray-100 focus:outline-none focus:border-amber-500"/>)}</div>
          </div>
          <div className="mt-2"><span className="text-[10px] text-gray-500 mb-0.5 block">{t.addrDetail}</span><input value={form.addrDetail||''} onChange={e=>upd({addrDetail:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/></div>
        </div>
        {/* 外籍員工區 */}
        <div className="bg-white/[0.02] border border-white/[0.08] rounded-xl p-3 space-y-3">
          <p className="text-xs text-amber-400 font-semibold">{t.foreignSection}</p>
          {fldP(t.permitNoLabel,'permitNo',false,confirmedP)}
          <div className="grid grid-cols-2 gap-2">
            <div><label className="text-[11px] text-gray-400 mb-1 block">{t.permitDate}</label><div className="flex gap-1"><input type="date" value={form.permitDate||''} onChange={e=>upd({permitDate:e.target.value})} className="flex-1 min-w-0 bg-white/[0.06] border border-white/[0.08] rounded-xl px-1 py-2 text-[10px] text-gray-100 focus:outline-none focus:border-amber-500" style={{colorScheme:'dark'}}/>{form.permitDate&&<button onClick={()=>upd({permitDate:''})} className="w-7 flex-shrink-0 rounded-lg bg-white/[0.06] text-gray-500 text-xs active:bg-red-500/20">✕</button>}</div></div>
            <div><label className="text-[11px] text-gray-400 mb-1 block">{t.permitExpiry}</label><div className="flex gap-1"><input type="date" value={form.permitExpiry||''} onChange={e=>upd({permitExpiry:e.target.value})} className="flex-1 min-w-0 bg-white/[0.06] border border-white/[0.08] rounded-xl px-1 py-2 text-[10px] text-gray-100 focus:outline-none focus:border-amber-500" style={{colorScheme:'dark'}}/>{form.permitExpiry&&<button onClick={()=>upd({permitExpiry:''})} className="w-7 flex-shrink-0 rounded-lg bg-white/[0.06] text-gray-500 text-xs active:bg-red-500/20">✕</button>}</div></div>
          </div>
          {prevHint(confirmedP,'permitDate',form.permitDate)}
          <div><label className="text-xs text-gray-400 mb-1 block">{t.permitOrgOpt}</label><select value={form.permitOrg||''} onChange={e=>upd({permitOrg:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"><option value="">—</option><option value={t.orgWDA}>{t.orgWDA}</option><option value={t.orgNIA}>{t.orgNIA}</option><option value={t.orgOther}>{t.orgOther}</option></select>{prevHint(confirmedP,'permitOrg',form.permitOrg)}</div>
          <div><label className="text-xs text-gray-400 mb-1 block">{t.schoolType}</label><select value={form.schoolType||'uni'} onChange={e=>upd({schoolType:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"><option value="lang">{t.schoolTypeLang}</option><option value="uni">{t.schoolTypeUni}</option><option value="master">{t.schoolTypeMaster}</option><option value="phd">{t.schoolTypePhd}</option></select></div>
          <div className="grid grid-cols-2 gap-2"><div>{fldP(t.school,'school',false,confirmedP)}</div><div>{fldP(t.major,'major',false,confirmedP)}</div></div>
        </div>
        <div className="pt-2 space-y-2">
          <button onClick={()=>genCode('basic',{nameZh:form.nameZh,nameVi:form.nameVi,phone:form.phone,email:form.email,addrCity:form.addrCity,addrDist:form.addrDist,addrDetail:form.addrDetail,school:form.school,major:form.major,schoolType:form.schoolType,permitNo:form.permitNo,permitDate:form.permitDate,permitExpiry:form.permitExpiry,permitOrg:form.permitOrg,gender:form.gender},setBasicCode)} className="w-full py-3 rounded-xl bg-amber-600 text-white text-sm font-bold active:bg-amber-700">{t.basicUpdateCode}</button>
          {reqErr&&<p className="text-xs text-red-400 text-center fi">{reqErr}</p>}
          {basicCode&&(<div className="space-y-2 fi">
            <div className="flex justify-center"><div className="bg-white p-2.5 rounded-xl"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(basicCode)}`} alt="QR" className="w-44 h-44"/></div></div>
            <div className="grid grid-cols-2 gap-2"><button onClick={()=>{navigator.clipboard.writeText(basicCode).catch(()=>{})}} className="py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-gray-300 text-sm font-medium">{t.copyBtn}</button><button onClick={()=>{const link=buildReqLink(location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html',basicCode);sendTicketFlex('📝 審核通知',t.lineReqPrefix,link,settings.lang==='vi'?T.vi.lineReqPrefix:'')}} className="py-2.5 rounded-xl text-white text-sm font-bold bg-[#06C755] active:bg-[#05b34c]">{t.sendViaLine}</button></div>
            <div><label className="text-xs text-gray-500 mb-1 block">{t.basicConfirmCode}</label><input value={confirmInput} onChange={e=>setConfirmInput(e.target.value)} placeholder={t.basicConfirmCode} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono focus:outline-none focus:border-amber-500"/></div>
            <button onClick={()=>applyConfirm('basic',{nameZh:form.nameZh,nameVi:form.nameVi,phone:form.phone,email:form.email,addrCity:form.addrCity,addrDist:form.addrDist,addrDetail:form.addrDetail,school:form.school,major:form.major,schoolType:form.schoolType,permitNo:form.permitNo,permitDate:form.permitDate,permitExpiry:form.permitExpiry,permitOrg:form.permitOrg,gender:form.gender},'confirmedProfile')} className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold active:bg-amber-700">{t.confirm}</button>
            {settings.lastSyncBasic&&<p className="text-[11px] text-gray-500 mt-1.5 text-center">{t.lastSyncAt}：{fmtSyncTime(settings.lastSyncBasic)}</p>}
            {confirmMsg==='ok'&&<p className="text-xs text-center text-emerald-400 fi">✓ {t.confirmSuccess}</p>}
            {confirmMsg==='fail'&&<p className="text-xs text-center text-red-400 fi">{t.confirmFail}</p>}
          </div>)}
        </div>
      </div>)}

      {subTab==='store'&&(<div className="space-y-4 fi">
        <h2 className="text-lg font-bold text-gray-100">{t.secStore}</h2>
        {storeChanged&&<div className="bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5"><p className="text-xs text-red-400">❗ {t.needConfirm}</p></div>}
        <div><label className="text-xs text-gray-400 mb-1 block">{t.teacherCode}</label><div className="bg-white/[0.04] rounded-xl px-3 py-2.5 text-base text-gray-300 font-mono">{settings.code}</div></div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.curStore}</label>
          <select value={form.storeSel||settings.store||''} onChange={e=>upd({storeSel:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"><option value="">—</option>{stores.map(s=><option key={s} value={s}>{s}</option>)}</select>
          {form.storeSel&&form.storeSel!==settings.store&&<p className="text-xs text-red-400 mt-1">{t.applyChange}：{form.storeSel}</p>}
        </div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.shift}<span className="text-red-400 ml-0.5">*</span></label>
          <div className="grid grid-cols-2 gap-2">{[['day',t.shiftDay],['night',t.shiftNight]].map(([s,l])=>(<button key={s} onClick={()=>upd({shift:s})} className={`py-2.5 rounded-xl text-sm font-semibold ${form.shift===s?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{l}</button>))}</div>
        </div>
        <div className="grid grid-cols-5 gap-3">
          <div className="col-span-2"><label className="text-xs text-gray-400 mb-1 block">{t.workStart}<span className="text-red-400 ml-0.5">*</span></label><select value={form.workStart?String(Number(form.workStart.split(':')[0])):''} onChange={e=>onWorkStartChange(e.target.value)} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-1 py-2.5 text-sm text-center text-gray-100 focus:outline-none focus:border-amber-500"><option value="">--</option>{Array.from({length:24},(_,i)=><option key={i} value={i}>{String(i).padStart(2,'0')}:00</option>)}</select></div>
          <div className="col-span-2 col-start-4"><label className="text-xs text-gray-400 mb-1 block">{t.workEnd}<span className="text-red-400 ml-0.5">*</span></label><select value={form.workEnd?String(Number(form.workEnd.split(':')[0])):''} onChange={e=>upd({workEnd:e.target.value===''?'':String(Number(e.target.value)).padStart(2,'0')+':00'})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-1 py-2.5 text-sm text-center text-gray-100 focus:outline-none focus:border-amber-500"><option value="">--</option>{Array.from({length:24},(_,i)=><option key={i} value={i}>{String(i).padStart(2,'0')}:00</option>)}</select></div>
        </div>
        {confirmedS&&((confirmedS.workStart||'')!==(form.workStart||'')||(confirmedS.workEnd||'')!==(form.workEnd||''))&&<p className="text-[11px] text-red-400">{t.prevConfirmed}：{confirmedS.workStart||'—'} ~ {confirmedS.workEnd||'—'}</p>}
        <div><label className="text-xs text-gray-400 mb-1 block">{t.workNote}<span className="text-[10px] text-gray-600 ml-1">({t.optional})</span></label><textarea value={form.workNote||''} onChange={e=>upd({workNote:e.target.value})} rows={2} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500 resize-none"/>{prevHint(confirmedS,'workNote',form.workNote)}</div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.unitPrice}</label>
          <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">$</span>
          <input type="number" inputMode="numeric" value={form.unitPrice} onChange={e=>upd({unitPrice:parseInt(e.target.value)||0})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl pl-8 pr-3 py-3 text-base text-gray-100 focus:outline-none focus:border-amber-500"/></div>
        </div>
        <div>
          <label className="text-xs text-gray-400 mb-2 block">{t.skills}</label>
          <div className="space-y-2">{SKILL_KEYS.map((k,i)=>({k,label:t[k],price:SKILL_PRICES[i]})).map(({k,label,price})=>{const checked=form.skills?.[k]||false;return(<button key={k} onClick={()=>upd({skills:{...(form.skills||{}),[k]:!checked}})} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${checked?'bg-white/[0.06] border border-amber-500/30':'bg-white/[0.02] border border-white/[0.06]'}`}><div className={`w-5 h-5 rounded flex items-center justify-center text-xs ${checked?'bg-amber-600 text-white':'bg-white/[0.06] text-gray-700'}`}>{checked?'✓':''}</div><span className={`text-sm ${checked?'text-gray-200':'text-gray-500'}`}>{label}</span>{price!=null&&<span className="text-xs text-gray-600 ml-auto">${price}</span>}</button>)})}</div>
        </div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.pregClient}<span className="text-red-400 ml-0.5">*</span></label><div className="grid grid-cols-2 gap-2">{[['yes',t.accept],['no',t.reject]].map(([v,l])=>(<button key={v} onClick={()=>upd({preg:v})} className={`py-2.5 rounded-xl text-sm font-semibold ${form.preg===v?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{l}</button>))}</div></div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.oilLabel}<span className="text-red-400 ml-0.5">*</span></label><div className="grid grid-cols-2 gap-2">{[['yes',t.accept],['no',t.reject]].map(([v,l])=>(<button key={v} onClick={()=>upd({oil:v})} className={`py-2.5 rounded-xl text-sm font-semibold ${form.oil===v?'bg-amber-600 text-white':'bg-white/[0.04] text-gray-500'}`}>{l}</button>))}</div></div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.techMentor}</label><input value={form.techMentor||''} onChange={e=>upd({techMentor:e.target.value})} placeholder={t.techMentorPlaceholder} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-amber-500"/>{prevHint(confirmedS,'techMentor',form.techMentor)}</div>
        <div><label className="text-xs text-gray-400 mb-1 block">{t.lockerNo}</label><select value={form.lockerNo||''} onChange={e=>upd({lockerNo:e.target.value})} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-200 focus:outline-none focus:border-amber-500"><option value="">--</option>{Array.from({length:100},(_,i)=>i+1).map(n=><option key={n} value={n}>{n}{t===T.zh?'號':''}</option>)}</select>{prevHint(confirmedS,'lockerNo',form.lockerNo)}</div>
        <div className="pt-2 space-y-2">
          <button onClick={()=>genCode('store',{store:form.storeSel||settings.store,shift:form.shift,workStart:form.workStart,workEnd:form.workEnd,workNote:form.workNote,unitPrice:form.unitPrice,skills:form.skills,preg:form.preg,oil:form.oil,techMentor:form.techMentor,lockerNo:form.lockerNo},setStoreCode)} className="w-full py-3 rounded-xl bg-amber-600 text-white text-sm font-bold active:bg-amber-700">{t.storeUpdateCode}</button>
          {reqErr&&<p className="text-xs text-red-400 text-center fi">{reqErr}</p>}
          {storeCode&&(<div className="space-y-2 fi">
            <div className="flex justify-center"><div className="bg-white p-2.5 rounded-xl"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(storeCode)}`} alt="QR" className="w-44 h-44"/></div></div>
            <div className="grid grid-cols-2 gap-2"><button onClick={()=>{navigator.clipboard.writeText(storeCode).catch(()=>{})}} className="py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-gray-300 text-sm font-medium">{t.copyBtn}</button><button onClick={()=>{const link=buildReqLink(location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html',storeCode);sendTicketFlex('📝 審核通知',t.lineReqPrefix,link,settings.lang==='vi'?T.vi.lineReqPrefix:'')}} className="py-2.5 rounded-xl text-white text-sm font-bold bg-[#06C755] active:bg-[#05b34c]">{t.sendViaLine}</button></div>
            <div><label className="text-xs text-gray-500 mb-1 block">{t.storeConfirmCode}</label><input value={confirmInput} onChange={e=>setConfirmInput(e.target.value)} placeholder={t.storeConfirmCode} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono focus:outline-none focus:border-amber-500"/></div>
            <button onClick={()=>applyConfirm('store',{store:form.storeSel||settings.store,shift:form.shift,workStart:form.workStart,workEnd:form.workEnd,workNote:form.workNote,unitPrice:form.unitPrice,skills:form.skills,preg:form.preg,oil:form.oil,techMentor:form.techMentor,lockerNo:form.lockerNo},'confirmedStore')} className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold active:bg-amber-700">{t.confirm}</button>
            {settings.lastSyncStore&&<p className="text-[11px] text-gray-500 mt-1.5 text-center">{t.lastSyncAt}：{fmtSyncTime(settings.lastSyncStore)}</p>}
            {confirmMsg==='ok'&&<p className="text-xs text-center text-emerald-400 fi">✓ {t.confirmSuccess}</p>}
            {confirmMsg==='fail'&&<p className="text-xs text-center text-red-400 fi">{t.confirmFail}</p>}
          </div>)}
        </div>
      </div>)}

      {subTab==='book'&&(<div className="space-y-4 fi">
        <div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.myBooking2}</h2></div>
        <BookingSection code={settings.code} t={t}/>
      </div>)}

      {subTab==='cust'&&<CustomerPage t={t} settings={settings} onClose={onClose}/>}
      {subTab==='notice'&&<NoticeManagePage t={t} settings={settings} onClose={onClose} onLogout={onLogout}/>}
      {subTab==='chart'&&<ChartPage t={t} settings={settings} onClose={onClose}/>}
      {subTab==='suggest'&&<SuggestPage t={t} settings={settings} onClose={onClose}/>}
      {subTab==='acupoint'&&<AcupointPage t={t} settings={settings}/>}

      {subTab==='backup'&&(<div className="space-y-4 fi">
        <div className="sticky top-0 z-10 -mx-4 px-4 py-2.5 bg-gray-950 flex items-center justify-center"><h2 className="text-lg font-bold text-gray-100">{t.backupCenter}</h2></div>
        <BackupSection settings={settings} t={t} onUpdate={onUpdate} lineUserId={lineUserId}/>
      </div>)}

      {subTab==='violation'&&(<div className="space-y-6 fi">
        <div>
          <div className="sticky top-0 z-10 -mx-4 px-4 py-1 bg-gray-950 flex items-center justify-center mb-2"><h2 className="text-sm font-semibold text-gray-300">{t.violationTitle}</h2></div>
          <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl px-4 py-6 text-center"><p className="text-sm text-gray-500">{t.noViolation}</p></div>
        </div>
        <div className="space-y-2">
          <p className="text-sm text-gray-400 font-medium">{t.violationCode}</p>
          <textarea rows={2} placeholder={t.connInput} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono focus:outline-none focus:border-amber-500 resize-none"/>
          <div className="flex gap-2">
            <button className="flex-1 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-gray-400 text-sm flex items-center justify-center gap-1"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M12 4v12m0 0l-4-4m4 4l4-4"/></svg></button>
            <button className="flex-1 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-gray-400 text-sm">{t.pasteBtn}</button>
          </div>
          <button className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold active:bg-amber-700">{t.confirm}</button>
        </div>
        <div className="pt-4 border-t border-white/[0.06]">
          <h2 className="text-lg font-bold text-gray-100 mb-3">{t.dutyTitle}</h2>
          <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl px-4 py-6 text-center"><p className="text-sm text-gray-500">{t.noDuty}</p></div>
        </div>
      </div>)}

      {subTab==='manage'&&(<div className="space-y-5 fi">
        <h2 className="text-lg font-bold text-gray-100">{t.manageCenter}</h2>
        {(()=>{const ghLocal=getGHConfig();const hasConn=!!(ghLocal&&ghLocal.token);return(
          <div className="space-y-3">
            <div className="flex items-center justify-between"><p className="text-sm text-gray-500 font-medium">{t.connection}</p><span className="text-xs">{hasConn?t.connOnline:t.connOffline}</span></div>
            {!hasConn&&!connMode&&(<button onClick={()=>setConnMode('apply')} className="w-full py-3 rounded-xl bg-amber-600/20 border border-amber-500/30 text-amber-400 text-sm font-semibold active:bg-amber-600/30">{t.connApply}</button>)}
            {connMode==='apply'&&(<div className="space-y-3 fi">
              <div className="flex justify-center"><div className="bg-white p-2.5 rounded-xl"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(settings.code+':'+devId)}`} alt="QR" className="w-40 h-40"/></div></div>
              <p className="text-[10px] text-gray-600 text-center font-mono select-all break-all">{settings.code}:{devId}</p><button onClick={()=>{const link=buildReqLink(location.origin+location.pathname.replace(/index\.html$/,'')+'auth.html',genConnReq(settings.code,devId));sendTicketFlex('🔗 連線申請',t.lineConnReqPrefix,link,settings.lang==='vi'?T.vi.lineConnReqPrefix:'')}} className="w-full py-2.5 rounded-xl text-white text-sm font-bold bg-[#06C755] active:bg-[#05b34c]">{t.sendViaLine}</button>
              <div><label className="text-xs text-gray-500 mb-1 block">{t.connCode}</label><textarea value={connInput} onChange={e=>setConnInput(e.target.value)} rows={2} placeholder={t.connInput} className="w-full bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-gray-100 font-mono focus:outline-none focus:border-amber-500 resize-none"/></div>
              <div className="flex gap-2"><button onClick={()=>{setConnMode(null);setConnInput('');setConnStatus('')}} className="flex-1 py-2.5 bg-white/[0.04] rounded-xl text-gray-500 text-sm">{t.cancel}</button><button onClick={()=>{const ghCfg=verifyActToken(connInput.trim(),settings.code,devId);if(ghCfg){saveGHConfigLocal(ghCfg);setConnStatus(t.connOk);setConnMode(null);setConnInput('')}else{setConnStatus(t.connFail)}}} className="flex-1 py-2.5 bg-amber-600 rounded-xl text-white text-sm font-bold">{t.confirm}</button></div>
              {connStatus&&<p className={`text-xs text-center ${connStatus.includes('✓')?'text-emerald-400':'text-red-400'}`}>{connStatus}</p>}
            </div>)}
          </div>
        )})()}
        <div className="pt-4 border-t border-white/[0.06] space-y-2">
          <button onClick={goAuth} disabled={goAuthChecking} className="w-full py-3.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-gray-300 text-sm font-semibold active:bg-white/[0.08] flex items-center justify-center gap-2 disabled:opacity-60">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
            {goAuthChecking?t.checking||'檢查中…':t.admin+' / '+t.supervisor}
          </button>
        </div>
        <div className="text-[10px] text-gray-700 font-mono break-all">{t.deviceId}: {devId}</div>
      </div>)}
      </div>
    </div>
    </BottomSheetModal>
  );
}

/* ══════════ Icons ══════════ */
const IC={
  home:<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0a1 1 0 01-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 01-1 1h-2z"/></svg>,
  monthly:<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>,
  yearly:<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>,
  settings:<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg>,
};

/* ══════════ App ══════════ */

// 掛到全域供 index.html 的 App 取用
window.__V=Object.assign(window.__V||{},{ChartPage,CustomerPage,BackupSection,SettingsPage});
