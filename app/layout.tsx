import type { Metadata, Viewport } from 'next';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'BFit Member',
  description: 'Không gian cá nhân cho lịch trình, vận động, dinh dưỡng và phục hồi.',
  icons: { icon: '/bfit-brand.svg' },
};

export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f3ec' },
    { media: '(prefers-color-scheme: dark)', color: '#161513' },
  ],
};

// Applies the saved appearance before the first paint so the page never flashes the other theme.
const themeScript = `try{var t=localStorage.getItem('bfit-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi" suppressHydrationWarning><body>
    <script dangerouslySetInnerHTML={{ __html: themeScript }} />
    {children}
  </body></html>;
}
