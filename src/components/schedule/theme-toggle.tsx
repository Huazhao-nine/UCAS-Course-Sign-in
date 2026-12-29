"use client";

import { useEffect, useSyncExternalStore } from "react";

type ThemeMode = "system" | "light" | "dark";

const THEME_STORAGE_KEY = "ucas-theme-mode";
const THEME_CHANGE_EVENT = "ucas-theme-mode-change";

const THEME_OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string }> = [
	{ value: "system", label: "自动" },
	{ value: "light", label: "浅色" },
	{ value: "dark", label: "深色" },
];

function readThemeMode(): ThemeMode {
	try {
		const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
		if (saved === "light" || saved === "dark" || saved === "system") {
			return saved;
		}
	} catch {}
	return "system";
}

function getServerThemeMode(): ThemeMode {
	return "system";
}

function subscribeThemeMode(notify: () => void) {
	window.addEventListener(THEME_CHANGE_EVENT, notify);
	window.addEventListener("storage", notify);
	return () => {
		window.removeEventListener(THEME_CHANGE_EVENT, notify);
		window.removeEventListener("storage", notify);
	};
}

function applyThemeToDocument(mode: ThemeMode) {
	const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
	const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
	document.documentElement.setAttribute("data-theme", resolved);
	document.documentElement.setAttribute("data-theme-mode", mode);
}

export function ThemeToggle() {
	const mode = useSyncExternalStore(subscribeThemeMode, readThemeMode, getServerThemeMode);

	useEffect(() => {
		applyThemeToDocument(mode);

		if (mode !== "system") {
			return;
		}

		const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
		const handleChange = () => applyThemeToDocument("system");
		mediaQuery.addEventListener("change", handleChange);
		return () => mediaQuery.removeEventListener("change", handleChange);
	}, [mode]);

	const selectMode = (nextMode: ThemeMode) => {
		try {
			window.localStorage.setItem(THEME_STORAGE_KEY, nextMode);
		} catch {}
		applyThemeToDocument(nextMode);
		window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
	};

	return (
		<div className="theme-segmented" role="radiogroup" aria-label="界面主题">
			{THEME_OPTIONS.map((option) => {
				const checked = mode === option.value;
				return (
					<button
						key={option.value}
						type="button"
						role="radio"
						data-mode={option.value}
						aria-checked={checked}
						className="theme-segmented__option"
						onClick={() => selectMode(option.value)}
					>
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
