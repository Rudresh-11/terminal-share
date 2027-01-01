// The address the site is served from, for links that must be absolute (share previews, sitemap).
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://terminal-share-2.onrender.com").replace(
  /\/+$/,
  ""
)

export const SITE_NAME = "Terminal Share"
export const SITE_TITLE = "Terminal Share: your terminal, live in their browser"
export const SITE_DESCRIPTION =
  "Run one command and send a link. Anyone with it can watch your terminal live, type into it, chat, and ask AI for commands."
