// @env browser
export const EN_STORAGE = {
  存储空间: "Storage usage",
  历史图片: "Images in chat history",
  其中的历史图片: "Includes images",
  "HTTP 缓存": "HTTP cache",
  "查看聊天记录、图片、诊断日志和 HTTP 缓存的占用。":
    "Check the space used by chats, images, diagnostic logs and the HTTP cache.",
  统计占用: "Check usage",
  重新统计: "Check again",
  "统计中…": "Checking…",
  "清除缓存…": "Clear cache…",
  清除缓存: "Clear cache",
  "清除中…": "Clearing…",
  "清除 HTTP 缓存？": "Clear the HTTP cache?",
  "将清除 Pilot 窗口的 HTTP 缓存（{0}）。下次访问时会重新下载。聊天、草稿、日志、登录状态和备份都会保留。":
    "Pilot will clear {0} of HTTP cache from this window and download resources again as needed. Chats, drafts, logs, sign-ins and backups will stay intact.",
  "已清除 HTTP 缓存。": "HTTP cache cleared.",
  "无法统计存储空间。请重试。": "Could not check storage usage. Try again.",
  "无法读取缓存大小。请重新统计。": "Could not read the cache size. Check again.",
  "无法清除 HTTP 缓存。请重新统计后重试。":
    "Could not clear the HTTP cache. Check usage and try again.",
  "缓存占用已变化或预览已失效。请重新统计。":
    "The cache size changed or the preview expired. Check usage again.",
  "有 {0} 项无法完整统计。请检查文件和访问权限后重试。":
    "Incomplete results for {0} items. Check the files and permissions, then try again.",
};

export const ZH_TW_STORAGE = {
  存储空间: "儲存空間",
  历史图片: "歷史圖片",
  其中的历史图片: "其中的歷史圖片",
  "HTTP 缓存": "HTTP 快取",
  "查看聊天记录、图片、诊断日志和 HTTP 缓存的占用。":
    "查看聊天記錄、圖片、診斷日誌和 HTTP 快取的佔用空間。",
  统计占用: "統計用量",
  重新统计: "重新統計",
  "统计中…": "統計中…",
  "清除缓存…": "清除快取…",
  清除缓存: "清除快取",
  "清除中…": "清除中…",
  "清除 HTTP 缓存？": "清除 HTTP 快取？",
  "将清除 Pilot 窗口的 HTTP 缓存（{0}）。下次访问时会重新下载。聊天、草稿、日志、登录状态和备份都会保留。":
    "將清除 Pilot 視窗的 HTTP 快取（{0}）。下次訪問時會重新下載。聊天、草稿、日誌、登入狀態和備份都會保留。",
  "已清除 HTTP 缓存。": "已清除 HTTP 快取。",
  "无法统计存储空间。请重试。": "無法統計儲存空間。請重試。",
  "无法读取缓存大小。请重新统计。": "無法讀取快取大小。請重新統計。",
  "无法清除 HTTP 缓存。请重新统计后重试。": "無法清除 HTTP 快取。請重新統計後重試。",
  "缓存占用已变化或预览已失效。请重新统计。": "快取大小已變更或預覽已失效。請重新統計。",
  "有 {0} 项无法完整统计。请检查文件和访问权限后重试。":
    "有 {0} 項無法完整統計。請檢查檔案和存取權限後重試。",
} satisfies Record<keyof typeof EN_STORAGE, string>;
