import { useCallback, useEffect, useRef, useState } from "react";
import type { TimestampResponse } from "@/lib/ucas/types";

const OFFSET_TTL_MS = 30 * 1000;
const CLOCK_TICK_MS = 30 * 1000;

export function useServerTimeOffset() {
	const timeOffsetRef = useRef<{ offset: number; fetchedAt: number } | null>(null);
	const [serverNowMs, setServerNowMs] = useState<number>(() => Date.now());

	const getServerTimeOffset = useCallback(async (): Promise<number> => {
		const cached = timeOffsetRef.current;
		if (cached && Date.now() - cached.fetchedAt < OFFSET_TTL_MS) {
			return cached.offset;
		}

		try {
			const start = Date.now();
			const res = await fetch("/api/course-uuid/timestamp", {
				cache: "no-store",
			});
			if (!res.ok) {
				throw new Error();
			}
			const data = (await res.json()) as TimestampResponse;
			if (data.success && typeof data.timestamp === "number") {
				const latency = Math.max(0, Date.now() - start);
				const serverTime = data.timestamp + Math.floor(latency / 2);
				const offset = serverTime - Date.now();
				timeOffsetRef.current = { offset, fetchedAt: Date.now() };
				setServerNowMs(Date.now() + offset);
				return offset;
			}
		} catch {}

		// 校准失败：优先用过期的缓存降级
		if (cached) return cached.offset;
		timeOffsetRef.current = { offset: 0, fetchedAt: Date.now() };
		return 0;
	}, []);

	const getCachedServerNow = useCallback((): number => {
		return Date.now() + (timeOffsetRef.current?.offset ?? 0);
	}, []);

	useEffect(() => {
		void getServerTimeOffset();

		const syncClock = () => {
			if (document.visibilityState === "visible") {
				setServerNowMs(Date.now() + (timeOffsetRef.current?.offset ?? 0));
			}
		};

		const intervalId = window.setInterval(syncClock, CLOCK_TICK_MS);
		const onVisibilityChange = () => {
			if (document.visibilityState === "visible") {
				setServerNowMs(Date.now() + (timeOffsetRef.current?.offset ?? 0));
				void getServerTimeOffset();
			}
		};
		document.addEventListener("visibilitychange", onVisibilityChange);

		return () => {
			window.clearInterval(intervalId);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, [getServerTimeOffset]);

	return {
		serverNowMs,
		getServerTimeOffset,
		getCachedServerNow,
	};
}
