import type { Metadata } from "next";
import "./globals.css";
import AccountSession from "./account-session";
import { LocaleProvider } from "./locale";
export const metadata: Metadata = { title: "Film Hub", description: "Your local team film room" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const themeScript = `(function(){var theme;try{theme=localStorage.getItem('filmhub-theme')}catch(e){}if(theme!=='light'&&theme!=='dark'){theme=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=theme})();`;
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
