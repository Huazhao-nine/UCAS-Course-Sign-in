import { useCallback, useEffect, useMemo, useState } from "react";
import type { AutoSignRunOutcome, AutoSignStatusPayload } from "@/lib/auto-sign/types";
import { getCourseRuleKey } from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type AuthCheckResponse = {
	initialized: boolean;
	authenticated: boolean;
};

export function useAutoSign() {
	const [initialized, setInitialized] = useState<boolean | null>(null);
	const [authenticated, setAuthenticated] = useState(false);
	const [status, setStatus] = useState<AutoSignStatusPayload | null>(null);
	const [busy, setBusy] = useState(false);

	const refreshStatus = useCallback(async () => {
		try {
			const res = await fetch("/api/auto-sign/status", { cache: "no-store" });
			if (res.status === 401) {
				setAuthenticated(false);
				setStatus(null);
				return null;
			}
			if (!res.ok) return null;
			const data = (await res.json()) as AutoSignStatusPayload;
			setStatus(data);
			setAuthenticated(true);
			setInitialized(true);
			return data;
		} catch {
			return null;
		}
	}, []);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const res = await fetch("/api/auto-sign/auth", { cache: "no-store" });
				if (!res.ok || cancelled) return;
				const data = (await res.json()) as AuthCheckResponse;
				if (cancelled) return;
				setInitialized(data.initialized === true);
				setAuthenticated(data.authenticated === true);
				if (data.authenticated) {
					await refreshStatus();
				}
			} catch {
				if (!cancelled) setInitialized(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [refreshStatus]);

	const unlockOrSetup = useCallback(
		async (secret: string): Promise<{ ok: boolean; message?: string }> => {
			setBusy(true);
			try {
				const res = await fetch("/api/auto-sign/auth", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ secret }),
				});
				const data = (await res.json().catch(() => ({}))) as { message?: string; initialized?: boolean };
				if (!res.ok) {
					return { ok: false, message: data.message ?? "口令验证失败" };
				}
				setInitialized(true);
				setAuthenticated(true);
				await refreshStatus();
				return { ok: true };
			} catch {
				return { ok: false, message: "网络异常，请重试" };
			} finally {
				setBusy(false);
			}
		},
		[refreshStatus],
	);

	const lock = useCallback(async () => {
		setBusy(true);
		try {
			await fetch("/api/auto-sign/auth", { method: "DELETE" });
		} finally {
			setAuthenticated(false);
			setStatus(null);
			setBusy(false);
		}
	}, []);

	const changePasscode = useCallback(async (newSecret: string): Promise<{ ok: boolean; message: string }> => {
		setBusy(true);
		try {
			const res = await fetch("/api/auto-sign/auth", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ newSecret }),
			});
			const data = (await res.json().catch(() => ({}))) as { message?: string };
			if (!res.ok) {
				return { ok: false, message: data.message ?? "口令修改失败" };
			}
			return { ok: true, message: data.message ?? "管理口令已更新" };
		} catch {
			return { ok: false, message: "网络异常，口令未修改" };
		} finally {
			setBusy(false);
		}
	}, []);

	const updateConfig = useCallback(
		async (patch: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> => {
			setBusy(true);
			try {
				const res = await fetch("/api/auto-sign/config", {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(patch),
				});
				const data = (await res.json().catch(() => ({}))) as AutoSignStatusPayload & { message?: string };
				if (res.status === 401) {
					setAuthenticated(false);
					setStatus(null);
					return { ok: false, message: "管理会话已失效，请重新解锁" };
				}
				if (!res.ok) {
					return { ok: false, message: data.message ?? "保存配置失败" };
				}
				setStatus(data);
				return { ok: true };
			} catch {
				return { ok: false, message: "网络异常，保存失败" };
			} finally {
				setBusy(false);
			}
		},
		[],
	);

	const isCourseEnabled = useCallback(
		(course: Pick<CourseItem, "courseId" | "courseName" | "teacherName">): boolean => {
			if (!status) return false;
			const key = getCourseRuleKey(course);
			return status.config.courses.some(
				(rule) => rule.key === key || (rule.courseId && course.courseId && rule.courseId === course.courseId),
			);
		},
		[status],
	);

	const toggleCourse = useCallback(
		async (course: Pick<CourseItem, "courseId" | "courseName" | "teacherName">, enabled: boolean) => {
			return updateConfig({
				toggleCourse: {
					key: getCourseRuleKey(course),
					courseId: course.courseId,
					courseName: course.courseName,
					teacherName: course.teacherName,
					enabled,
				},
			});
		},
		[updateConfig],
	);

	const runNow = useCallback(async (): Promise<{ ok: boolean; outcome?: AutoSignRunOutcome; message?: string }> => {
		setBusy(true);
		try {
			const res = await fetch("/api/auto-sign/run", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ trigger: "manual" }),
			});
			const data = (await res.json().catch(() => ({}))) as {
				outcome?: AutoSignRunOutcome;
				status?: AutoSignStatusPayload;
				message?: string;
			};
			if (res.status === 401) {
				setAuthenticated(false);
				setStatus(null);
				return { ok: false, message: "管理会话已失效，请重新解锁" };
			}
			if (!res.ok) {
				return { ok: false, message: data.message ?? "执行失败" };
			}
			if (data.status) {
				setStatus(data.status);
			}
			return { ok: true, outcome: data.outcome, message: data.outcome?.reason };
		} catch {
			return { ok: false, message: "网络异常，检测未完成" };
		} finally {
			setBusy(false);
		}
	}, []);

	const testFeishu = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
		setBusy(true);
		try {
			const res = await fetch("/api/auto-sign/test-notify", { method: "POST" });
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
			return {
				ok: res.ok && data.ok === true,
				message: data.message ?? (res.ok ? "测试消息已发送" : "飞书通知发送失败"),
			};
		} catch {
			return { ok: false, message: "网络异常，测试通知未发送" };
		} finally {
			setBusy(false);
		}
	}, []);

	const enabledCourseCount = useMemo(() => status?.config.courses.length ?? 0, [status]);

	return {
		initialized,
		authenticated,
		status,
		busy,
		enabledCourseCount,
		refreshStatus,
		unlockOrSetup,
		lock,
		changePasscode,
		updateConfig,
		isCourseEnabled,
		toggleCourse,
		runNow,
		testFeishu,
	};
}
