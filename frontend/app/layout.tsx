import type { Metadata } from "next";
import "./globals.css";
import "./profile.css";
import AccountSession from "../features/accounts/account-session";
import { LocaleProvider } from "../lib/locale";
export const metadata: Metadata = { title: "Film Hub", description: "Your local team film room" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const themeScript = `(function(){var theme;try{theme=localStorage.getItem('filmhub-theme')}catch(e){}if(theme!=='light'&&theme!=='dark'){theme=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=theme;var palette;try{palette=localStorage.getItem('filmhub-palette')}catch(e){}document.documentElement.dataset.palette=['indigo','charcoal','orange'].indexOf(palette)>=0?palette:'indigo'})();`;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <LocaleProvider>
          <AccountSession />
          {children}
        </LocaleProvider>
      </body>
    </html>
  );
}
