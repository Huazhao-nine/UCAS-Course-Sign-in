import type { Metadata, Viewport } from "next";
import { Noto_Sans_SC, Noto_Serif_SC } from "next/font/google";
import Script from "next/script";
import "./globals.css";

export const dynamic = "force-dynamic";

const notoSans = Noto_Sans_SC({
	variable: "--font-noto-sans",
	subsets: ["latin"],
	weight: ["400", "500", "700"],
});

const notoSerif = Noto_Serif_SC({
	variable: "--font-noto-serif",
	subsets: ["latin"],
	weight: ["400", "600", "700"],
});

export const metadata: Metadata = {
	title: "UCAS Course Sign in",
	description: "查询周课表或当日课程，查看签到状态并记录课程备注。",
	icons: {
		icon: "/ucas.svg",
		shortcut: "/ucas.svg",
		apple: "/ucas.svg",
	},
};

export const viewport: Viewport = {
	themeColor: [
		{ media: "(prefers-color-scheme: light)", color: "#f1f5fb" },
		{ media: "(prefers-color-scheme: dark)", color: "#141f31" },
	],
};

const themeInitScript = `
(function () {
	try {
		var saved = localStorage.getItem('ucas-theme-mode');
		var mode = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
		var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		var resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
		document.documentElement.setAttribute('data-theme', resolved);
		document.documentElement.setAttribute('data-theme-mode', mode);
	} catch (e) {
		var fallbackDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		document.documentElement.setAttribute('data-theme', fallbackDark ? 'dark' : 'light');
		document.documentElement.setAttribute('data-theme-mode', 'system');
	}
})();
`;

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html
			lang="zh-CN"
			suppressHydrationWarning
			className={`${notoSans.variable} ${notoSerif.variable} h-full antialiased`}
		>
			<body className="min-h-full flex flex-col">
				<Script id="theme-init" strategy="beforeInteractive">
					{themeInitScript}
				</Script>
				{children}
			</body>
		</html>
	);
}
