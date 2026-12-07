"use client";

import { FormEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";
import { CourseNoteButton } from "./course-note";

type CourseItem = {
	id: string;
	uuid: string;
	courseId?: string;
	courseName: string;
	teacherName: string;
	classroom: string;
	weekDay: string;
	classBeginTime: string;
	classEndTime: string;
	signStatus: string;
	scheduleDate?: string;
};

type QueryResponse = {
	date: string;
	total: number;
	courses: CourseItem[];
};

type WeekResponse = {
	weekStart: string;
	weekEnd: string;
	total: number;
	days: Array<{ date: string; courses: CourseItem[] }>;
};

type DirectSignResponse = {
	success?: boolean;
	message?: string;
	upstreamStatus?: string;
	result?: {
		stuSignId?: string;
		stuSignStatus?: string;
	};
};

type StatusKind = "idle" | "loading" | "success" | "error" | "info";
type ToastState = { kind: Exclude<StatusKind, "idle">; message: string };
type ScheduleView = "day" | "week";
const SCHEDULE_VIEWS = [
	{ value: "week", label: "本周课表" },
	{ value: "day", label: "当日课表" },
] as const;

type WeekScheduleCache = {
	weekStart: string;
	cachedAt: number;
	days: WeekResponse["days"];
};

type SavedCredentials = {
	username: string;
	password: string;
};

const WEEK_SCHEDULE_CACHE_PREFIX = "ucas-week-schedule-cache-v4:";
const SAVED_CREDENTIALS_KEY = "ucas-saved-credentials-v1";
// UCAS 的 get_timestamp.do 与 stu_scan_sign.action 运行在不同服务器上，
// 两者时钟偏差约 3.5s。校准对齐了 timestamp API，需要减去缓冲才能被 sign API 接受。
const SIGN_TIMESTAMP_BUFFER_MS = 3 * 1000;

const DEFAULT_TEST_USERNAME = (process.env.NEXT_PUBLIC_UCAS_TEST_USERNAME ?? "").trim();
const DEFAULT_TEST_PASSWORD = process.env.NEXT_PUBLIC_UCAS_TEST_PASSWORD ?? "";
const PERIODS = [
	{ n: 1, t: "8:30-9:15" },
	{ n: 2, t: "9:20-10:05" },
	{ n: 3, t: "10:25-11:10" },
	{ n: 4, t: "11:15-12:00" },
	{ n: 5, t: "13:30-14:15" },
	{ n: 6, t: "14:20-15:05" },
	{ n: 7, t: "15:25-16:10" },
	{ n: 8, t: "16:15-17:00" },
	{ n: 9, t: "17:05-17:50" },
	{ n: 10, t: "18:30-19:15" },
	{ n: 11, t: "19:20-20:05" },
	{ n: 12, t: "20:15-21:00" },
	{ n: 13, t: "21:05-21:50" }
] as const;

function toYyyyMMdd(dateInput: string): string {
	return dateInput.replace(/-/g, "");
}

function toDateInput(compactDate: string): string {
	return `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`;
}

function formatWeekday(compactDate: string): string {
	const value = new Date(`${toDateInput(compactDate)}T12:00:00`);
	return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][value.getDay()] ?? "";
}

function attachScheduleDates(days: WeekResponse["days"]): WeekResponse["days"] {
	return days.map((day) => ({
		...day,
		courses: day.courses.map((course) => ({ ...course, scheduleDate: toDateInput(day.date) }))
	}));
}

function getWeekCacheKey(username: string, weekStart: string): string {
	let hash = 2166136261;
	for (const char of username.trim()) {
		hash ^= char.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return `${WEEK_SCHEDULE_CACHE_PREFIX}${(hash >>> 0).toString(36)}:${weekStart}`;
}

function readWeekScheduleCache(username: string, weekStart: string): WeekScheduleCache | null {
	try {
		const raw = window.localStorage.getItem(getWeekCacheKey(username, weekStart));
		if (!raw) return null;
		const cache = JSON.parse(raw) as WeekScheduleCache;
		if (!Array.isArray(cache.days) || cache.weekStart !== weekStart || typeof cache.cachedAt !== "number") return null;
		return cache;
	} catch {
		return null;
	}
}

function writeWeekScheduleCache(username: string, weekStart: string, days: WeekResponse["days"]): void {
	try {
		window.localStorage.setItem(getWeekCacheKey(username, weekStart), JSON.stringify({ weekStart, cachedAt: Date.now(), days } satisfies WeekScheduleCache));
	} catch {}
}

function clearWeekScheduleCaches(): void {
	try {
		for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
			const key = window.localStorage.key(index);
			if (key && /^ucas-week-schedule-cache-v\d+:/.test(key)) window.localStorage.removeItem(key);
		}
	} catch {}
}

function readSavedCredentials(): SavedCredentials | null {
	try {
		const raw = window.localStorage.getItem(SAVED_CREDENTIALS_KEY);
		if (!raw) return null;
		const credentials = JSON.parse(raw) as SavedCredentials;
		if (typeof credentials.username !== "string" || typeof credentials.password !== "string" || !credentials.username.trim() || !credentials.password) {
			return null;
		}
		return { username: credentials.username.trim(), password: credentials.password };
	} catch {
		return null;
	}
}

function saveCredentials(username: string, password: string): void {
	try {
		window.localStorage.setItem(SAVED_CREDENTIALS_KEY, JSON.stringify({ username: username.trim(), password } satisfies SavedCredentials));
	} catch {}
}

function clearSavedCredentials(): void {
	try {
		window.localStorage.removeItem(SAVED_CREDENTIALS_KEY);
	} catch {}
}

function formatCachedAt(timestamp: number): string {
	return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(timestamp);
}

function getWeekStart(compactDate: string): string {
	const value = new Date(`${toDateInput(compactDate)}T12:00:00`);
	value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
	return `${value.getFullYear()}${String(value.getMonth() + 1).padStart(2, "0")}${String(value.getDate()).padStart(2, "0")}`;
}

function getTodayInputDate(): string {
	const now = new Date();
	const offset = now.getTimezoneOffset() * 60000;
	return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function parseClockToMinutes(value: string): number {
	const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
	if (!match) {
		return 0;
	}
	return Number(match[1]) * 60 + Number(match[2]);
}

type CoursePeriodRange = {
	start: number;
	end: number;
};

function getCoursePeriodRange(course: CourseItem): CoursePeriodRange | null {
	const start = parseClockToMinutes(course.classBeginTime);
	const end = parseClockToMinutes(course.classEndTime);
	if (!start || !end || end <= start) {
		return null;
	}

	const matched = PERIODS.filter((period) => {
		const [periodStart, periodEnd] = period.t.split("-").map(parseClockToMinutes);
		return start < periodEnd && end > periodStart;
	});
	if (matched.length === 0) {
		return null;
	}

	return { start: matched[0].n, end: matched[matched.length - 1].n };
}

function formatCoursePeriods(course: CourseItem): string {
	const range = getCoursePeriodRange(course);
	if (!range) {
		return "--";
	}

	const first = PERIODS[range.start - 1];
	const last = PERIODS[range.end - 1];
	const lesson = first.n === last.n ? `第 ${first.n} 节` : `第 ${first.n}-${last.n} 节`;
	return `${lesson}（${first.t}${first.n === last.n ? "" : `-${last.t.split("-")[1]}`}）`;
}

function extractClockTime(value: string): string | null {
	if (!value) {
		return null;
	}
	const timeMatch = value.match(/(\d{2}:\d{2}(?::\d{2})?)$/);
	if (!timeMatch) {
		return null;
	}
	return timeMatch[1].length === 5 ? `${timeMatch[1]}:00` : timeMatch[1];
}

function buildDateTimeFromClock(dateInput: string, clockTime: string | null): Date | null {
	if (!clockTime) {
		return null;
	}

	const parsed = new Date(`${dateInput}T${clockTime}`);
	if (Number.isNaN(parsed.getTime())) {
		return null;
	}
	return parsed;
}

export default function Home() {
	const [username, setUsername] = useState(DEFAULT_TEST_USERNAME);
	const [password, setPassword] = useState(DEFAULT_TEST_PASSWORD);
	const [showPassword, setShowPassword] = useState(false);
	const [rememberCredentials, setRememberCredentials] = useState(false);
	const [date, setDate] = useState(getTodayInputDate);
	const [keyword, setKeyword] = useState("");
	const [courses, setCourses] = useState<CourseItem[]>([]);
	const [weeklyDays, setWeeklyDays] = useState<WeekResponse["days"]>([]);
	const [scheduleOwner, setScheduleOwner] = useState("");
	const [scheduleView, setScheduleView] = useState<ScheduleView>("week");
	const [weekCacheUpdatedAt, setWeekCacheUpdatedAt] = useState<number | null>(null);
	const [queryFeedback, setQueryFeedback] = useState<ToastState | null>(null);
	const [toast, setToast] = useState<ToastState | null>(null);
	const [loading, setLoading] = useState(false);
	const [signingCourseUuid, setSigningCourseUuid] = useState("");
	const toastTimerRef = useRef<number | null>(null);

	const showToast = (kind: StatusKind, message: string) => {
		if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
		if (kind === "idle") {
			setToast(null);
			return;
		}
		setToast({ kind, message });
		toastTimerRef.current = window.setTimeout(() => setToast(null), kind === "error" ? 6500 : 4200);
	};

	const updateActionStatus = (kind: StatusKind, message: string) => {
		showToast(kind, message);
	};

	const timeOffsetRef = useRef<{ offset: number; fetchedAt: number } | null>(null);
	const OFFSET_TTL_MS = 30 * 1000;

	const getServerTimeOffset = async (): Promise<number> => {
		const cached = timeOffsetRef.current;
		if (cached && Date.now() - cached.fetchedAt < OFFSET_TTL_MS) {
			return cached.offset;
		}

		try {
			const start = Date.now();
			const res = await fetch("/api/course-uuid/timestamp", {
				cache: "no-store"
			});
			if (!res.ok) {
				throw new Error();
			}
			const data = await res.json();
			if (data.success && typeof data.timestamp === "number") {
				const latency = Math.max(0, Date.now() - start);
				const serverTime = data.timestamp + Math.floor(latency / 2);
				const offset = serverTime - Date.now();
				timeOffsetRef.current = { offset, fetchedAt: Date.now() };
				return offset;
			}
		} catch {}

		// 校准失败：优先用过期的缓存降级
		if (cached) return cached.offset;
		timeOffsetRef.current = { offset: 0, fetchedAt: Date.now() };
		return 0;
	};

	useEffect(() => {
		void getServerTimeOffset();
	}, []);

	useEffect(() => {
		const saved = readSavedCredentials();
		if (!saved) return;
		setUsername(saved.username);
		setPassword(saved.password);
		setRememberCredentials(true);
	}, []);

	useEffect(() => {
		if (!rememberCredentials || !username.trim() || !password) return;
		saveCredentials(username, password);
	}, [rememberCredentials, username, password]);

	useEffect(() => () => {
		if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
	}, []);

	const deferredKeyword = useDeferredValue(keyword);

	const filteredCourses = useMemo(() => {
		const word = deferredKeyword.trim().toLowerCase();
		if (!word) {
			return courses;
		}
		return courses.filter((item) => {
			return item.courseName.toLowerCase().includes(word) || item.teacherName.toLowerCase().includes(word);
		});
	}, [courses, deferredKeyword]);

	const dailySchedule = useMemo(() => {
		const scheduled: Array<{ course: CourseItem; range: CoursePeriodRange }> = [];
		const unmatched: CourseItem[] = [];

		for (const course of filteredCourses) {
			const range = getCoursePeriodRange(course);
			if (range) {
				scheduled.push({ course, range });
			} else {
				unmatched.push(course);
			}
		}

		scheduled.sort((a, b) => a.range.start - b.range.start || a.range.end - b.range.end);
		return { scheduled, unmatched };
	}, [filteredCourses]);

	const hasCourses = courses.length > 0;
	const hasWeeklyCourses = weeklyDays.some((day) => day.courses.length > 0);
	const unmatchedCourses = scheduleView === "week"
		? weeklyDays.flatMap((day) => day.courses.filter((course) => !getCoursePeriodRange(course)))
		: dailySchedule.unmatched;
	const queryAttempted = queryFeedback !== null;
	const hasKeyword = keyword.trim().length > 0;
	const emptyHelpText = hasKeyword ? "可先清空筛选词，再查看全部课程" : "检查日期是否为上课日，并确认学号与密码正确";

	const renderCourseNote = (course: CourseItem) => scheduleOwner ? (
		<CourseNoteButton
			account={scheduleOwner}
			courseId={course.courseId}
			courseName={course.courseName}
			teacherName={course.teacherName}
		/>
	) : null;

	const queryCourses = async (skipWeekCache = false) => {
		const reportStatus = (kind: ToastState["kind"], message: string) => {
			setQueryFeedback({ kind, message });
			if (skipWeekCache) showToast(kind, message);
		};
		const compactDate = toYyyyMMdd(date);
		const safeUsername = username.trim();
		const weekStart = getWeekStart(compactDate);
		if (scheduleView === "week" && !skipWeekCache && safeUsername) {
			const cache = readWeekScheduleCache(safeUsername, weekStart);
			if (cache) {
				setScheduleOwner(safeUsername);
				setCourses([]);
				setWeeklyDays(attachScheduleDates(cache.days));
				setWeekCacheUpdatedAt(cache.cachedAt);
				reportStatus("success", `已载入本地缓存（${formatCachedAt(cache.cachedAt)}），可随时刷新本周`);
				return;
			}
		}

		setLoading(true);
		reportStatus("loading", "正在查询课程…");

		try {
			const res = await fetch("/api/course-uuid/query", {
				method: "POST",
				headers: {
					"Content-Type": "application/json"
				},
				body: JSON.stringify({
					username: safeUsername,
					password,
					date: compactDate,
					week: scheduleView === "week"
				})
			});

			const data = (await res.json()) as (QueryResponse | WeekResponse) & { message?: string };

			if (!res.ok) {
				setCourses([]);
				setWeeklyDays([]);
				setWeekCacheUpdatedAt(null);
				reportStatus("error", data.message ?? "查询失败，请重试");
				return;
			}

			setScheduleOwner(safeUsername);
			if (scheduleView === "week") {
				const weekData = data as WeekResponse;
				const cachedDays = weekData.days ?? [];
				setCourses([]);
				setWeeklyDays(attachScheduleDates(cachedDays));
				writeWeekScheduleCache(safeUsername, weekData.weekStart, cachedDays);
				setWeekCacheUpdatedAt(Date.now());
				reportStatus("success", `已查询到本周 ${weekData.total ?? 0} 门课程`);
			} else {
				const dayData = data as QueryResponse;
				setWeeklyDays([]);
				setWeekCacheUpdatedAt(null);
				setCourses(dayData.courses ?? []);
				reportStatus("success", `已查询到当天 ${dayData.total} 门课程`);
			}
		} catch {
			setCourses([]);
			setWeeklyDays([]);
			setWeekCacheUpdatedAt(null);
			reportStatus("error", "网络异常，请稍后重试");
		} finally {
			setLoading(false);
		}
	};

	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setShowPassword(false);
		void queryCourses();
	};

	const changeScheduleView = (view: ScheduleView) => {
		if (view === scheduleView) return;
		setScheduleView(view);
		setCourses([]);
		setWeeklyDays([]);
		setWeekCacheUpdatedAt(null);
		setQueryFeedback(null);
		showToast("idle", "");
	};

	const onClearWeekCache = () => {
		clearWeekScheduleCaches();
		setWeekCacheUpdatedAt(null);
		updateActionStatus("info", "本地课表缓存已清除；再次查询将访问课表接口");
	};

	const onRememberCredentialsChange = (checked: boolean) => {
		setRememberCredentials(checked);
		if (!checked) {
			clearSavedCredentials();
			updateActionStatus("info", "已清除本机保存的账号和密码");
			return;
		}
		if (username.trim() && password) {
			saveCredentials(username, password);
			updateActionStatus("info", "账号和密码将仅保存在当前浏览器中");
		}
	};

	const onClearSavedCredentials = () => {
		clearSavedCredentials();
		setRememberCredentials(false);
		setShowPassword(false);
		setUsername("");
		setPassword("");
		updateActionStatus("info", "已清除本机保存的账号和密码");
	};

	const refreshCoursesAfterSign = async (): Promise<{ ok: true; total: number } | { ok: false }> => {
		const safeUsername = username.trim();
		try {
			const res = await fetch("/api/course-uuid/query", {
				method: "POST",
				headers: {
					"Content-Type": "application/json"
				},
				body: JSON.stringify({
					username: safeUsername,
					password,
					date: toYyyyMMdd(date),
					week: scheduleView === "week"
				})
			});

			const data = (await res.json()) as (QueryResponse | WeekResponse) & { message?: string };
			if (!res.ok) {
				return { ok: false };
			}

			setScheduleOwner(safeUsername);
			if (scheduleView === "week") {
				const weekData = data as WeekResponse;
				const cachedDays = weekData.days ?? [];
				setWeeklyDays(attachScheduleDates(cachedDays));
				writeWeekScheduleCache(safeUsername, weekData.weekStart, cachedDays);
				setWeekCacheUpdatedAt(Date.now());
				return { ok: true, total: weekData.total ?? 0 };
			}
			const dayData = data as QueryResponse;
			setCourses(dayData.courses ?? []);
			return { ok: true, total: dayData.total ?? dayData.courses.length };
		} catch {
			return { ok: false };
		}
	};

	const onCourseSign = async (course: CourseItem) => {
		const safeUsername = username.trim();
		if (!safeUsername || !password) {
			updateActionStatus("error", "请先输入学号和密码");
			return;
		}

		const courseDate = course.scheduleDate ?? date;
		const classBegin = buildDateTimeFromClock(courseDate, extractClockTime(course.classBeginTime));
		const classEnd = buildDateTimeFromClock(courseDate, extractClockTime(course.classEndTime));
		if (!classBegin || !classEnd) {
			updateActionStatus("error", "课程时间信息异常，暂不支持直接签到");
			return;
		}
		const now = Date.now() + (timeOffsetRef.current?.offset ?? 0);
		if (now < classBegin.getTime() - 30 * 60 * 1000 || now > classEnd.getTime()) {
			updateActionStatus("error", "当前不在签到时间（开课前30分钟至下课前可签到）");
			return;
		}

		setSigningCourseUuid(course.uuid);
		updateActionStatus("loading", "正在发起签到…");

		try {
			const offset = await getServerTimeOffset();
			const signTimestamp = Date.now() + offset - SIGN_TIMESTAMP_BUFFER_MS;

			const res = await fetch("/api/course-uuid/sign", {
				method: "POST",
				headers: {
					"Content-Type": "application/json"
				},
				body: JSON.stringify({
					username: safeUsername,
					password,
					courseSchedId: course.id,
					timestamp: signTimestamp
				})
			});

			const data = (await res.json()) as DirectSignResponse;

			if (!res.ok || !data.success) {
				updateActionStatus("error", data.message ?? "签到失败，请稍后重试");
				return;
			}

			const signIdText = data.result?.stuSignId ? `（签到记录 ${data.result.stuSignId}）` : "";
			const refreshed = await refreshCoursesAfterSign();
			if (refreshed.ok) {
				updateActionStatus("success", `${data.message ?? "签到成功"}${signIdText}，课程状态已刷新`);
			} else {
				updateActionStatus(
					"info",
					`${data.message ?? "签到成功"}${signIdText}，但课程状态刷新失败，请手动查询`
				);
			}
		} catch {
			updateActionStatus("error", "网络异常，签到请求未完成");
		} finally {
			setSigningCourseUuid("");
		}
	};

	return (
		<>
			<div className="course-app">
				<main className="course-shell">
					{toast ? (
						<div className={`toast-notification toast-notification--${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
							<p>{toast.message}</p>
							<button type="button" onClick={() => setToast(null)} aria-label="关闭提示">×</button>
						</div>
					) : null}
						<header className="course-masthead">
							<a href="#main-content" className="sr-only focus:not-sr-only skip-link">
								跳到主要内容
							</a>
							<span className="course-masthead__mark" aria-hidden="true">UCAS</span>
							<div>
								<h1>课程签到</h1>
								<p className="course-masthead__school">中国科学院大学</p>
							</div>
						</header>

						<section
							id="main-content"
							className="course-workspace"
						>
							<form className="course-query" onSubmit={onSubmit} aria-labelledby="query-title">
								<div className="course-query__heading">
									<h2 id="query-title">查询课表</h2>
									<GlassTabs<ScheduleView>
										aria-label="课表查询范围"
										options={SCHEDULE_VIEWS}
										value={scheduleView}
										onValueChange={changeScheduleView}
										size="lg"
										className="course-view-tabs"
										highlightClassName="course-view-tabs__highlight"
									/>
								</div>

								<div className="course-query__fields">
									<div className="course-field">
										<label htmlFor="student-id">学号</label>
										<input
											id="student-id"
											className="course-input"
											name="studentId"
											value={username}
											onChange={(event) => setUsername(event.target.value)}
											autoComplete="username"
											autoCapitalize="none"
											spellCheck={false}
											required
										/>
									</div>

									<div className="course-field">
										<label htmlFor="student-password">密码</label>
										<div className="course-password-control">
											<input
												id="student-password"
												className="course-input"
												type={showPassword ? "text" : "password"}
												name="password"
												value={password}
												onChange={(event) => setPassword(event.target.value)}
												autoComplete="current-password"
												autoCapitalize="none"
												autoCorrect="off"
												spellCheck={false}
												required
											/>
											<button
												type="button"
												className="course-password-toggle"
												aria-controls="student-password"
												aria-label={showPassword ? "隐藏密码" : "显示密码"}
												onClick={() => setShowPassword((visible) => !visible)}
											>
												{showPassword ? "隐藏" : "显示"}
											</button>
										</div>
									</div>

									<div className="course-field date-field">
										<label htmlFor="course-date">日期</label>
										<div className="course-date-control">
											<input
												type="date"
												id="course-date"
												className="course-input course-date-input"
												name="courseDate"
												value={date}
												onChange={(event) => setDate(event.target.value)}
												required
											/>
											<button
												type="button"
												className="course-quiet-button course-today-button"
												onClick={() => setDate(getTodayInputDate())}
												aria-label="将查询日期设为今天"
											>
												今天
											</button>
										</div>
									</div>

									<GlassButton
										material="tinted"
										size="lg"
										pull={false}
										disabled={loading}
										className="course-query-submit"
										type="submit"
										aria-busy={loading}
									>
										{loading ? "查询中…" : scheduleView === "week" ? "查询本周课表" : "查询当天课程"}
									</GlassButton>
								</div>
								{queryFeedback && queryFeedback.kind !== "loading" ? (
									<p
										className="course-query__feedback"
										role={queryFeedback.kind === "error" ? "alert" : "status"}
									>
										{queryFeedback.message}
									</p>
								) : null}
								<div className="course-storage">
									<div className="course-storage__row">
										<label className="course-storage__toggle">
											<input
												type="checkbox"
												checked={rememberCredentials}
												aria-describedby={rememberCredentials ? "course-storage-help" : undefined}
												onChange={(event) => onRememberCredentialsChange(event.target.checked)}
											/>
											<span>记住账号和密码</span>
										</label>
										{rememberCredentials ? (
											<button type="button" className="course-quiet-button course-storage__clear" aria-label="清除本机保存的账号和密码" onClick={onClearSavedCredentials}>
												清除保存
											</button>
										) : null}
									</div>
									{rememberCredentials ? <p className="course-storage__help" id="course-storage-help">仅保存在此浏览器，未额外加密。</p> : null}
								</div>

							</form>

							<div className="panel query-workspace course-timetable rounded-2xl p-5 sm:p-6">
								<div className="schedule-section mt-6 border-t border-[color:var(--line)] pt-5">
									<div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
										<h2 className="font-[var(--font-serif)] text-2xl font-semibold">{scheduleView === "week" ? "本周课表" : "当日课表"}</h2>
										{scheduleView === "day" && hasCourses ? (
											<input
												className="focus-ring input-surface min-h-11 w-full rounded-xl border border-[color:var(--line)] px-4 py-2 text-sm md:w-auto md:min-w-[230px]"
												name="courseFilter"
												aria-label="筛选课程"
												value={keyword}
												onChange={(e) => setKeyword(e.target.value)}
												placeholder="输入课程名或教师姓名进行筛选"
											/>
										) : null}
										{scheduleView === "week" ? (
											<div className="weekly-cache-actions">
												{weekCacheUpdatedAt ? <span>缓存：{formatCachedAt(weekCacheUpdatedAt)}</span> : null}
												<button type="button" className="action-btn action-btn--secondary min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold" disabled={loading} onClick={() => void queryCourses(true)}>刷新本周</button>
												<button type="button" className="action-btn action-btn--quiet min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold" onClick={onClearWeekCache}>清除本地缓存</button>
											</div>
										) : null}
									</div>

									<div className="mt-4 space-y-3">
										{scheduleView === "week" ? (
											hasWeeklyCourses ? (
												<div className="weekly-schedule-wrap" aria-label="本周课程时间表">
													<div className="weekly-schedule-grid">
														<div className="weekly-schedule-corner">节次</div>
														{weeklyDays.map((day, index) => <div key={day.date} className={`weekly-schedule-day-header ${toDateInput(day.date) === date ? "weekly-schedule-day-header--today" : ""}`} style={{ gridColumn: index + 2 }}><strong>{formatWeekday(day.date)}</strong><span>{toDateInput(day.date).slice(5).replace("-", "/")}</span></div>)}
														{PERIODS.map((period) => <div key={period.n} className="weekly-schedule-period" style={{ gridRow: period.n + 1 }}><strong>{period.n}</strong><span>{period.t}</span></div>)}
														{PERIODS.flatMap((period) => weeklyDays.map((day, index) => <div key={`${day.date}-line-${period.n}`} className="weekly-schedule-line" style={{ gridColumn: index + 2, gridRow: period.n + 1 }} />))}
														{weeklyDays.flatMap((day, dayIndex) => day.courses.map((course) => {
															const range = getCoursePeriodRange(course);
															if (!range) return null;
															const signed = course.signStatus === "1";
															const courseKey = `${day.date}-${course.id}-${course.uuid}`;
															const signingThisCourse = signingCourseUuid === course.uuid;
															return <article key={courseKey} style={{ gridColumn: dayIndex + 2, gridRow: `${range.start + 1} / ${range.end + 2}` }} className={`weekly-grid-course ${signed ? "weekly-grid-course--signed" : "weekly-grid-course--unsigned"}`}>
																<div className="weekly-grid-course__content">
																	<div><h3 title={course.courseName || ""}>{course.courseName || "--"}</h3><span>{signed ? "已签到" : "未签到"}</span></div>
																	<p>{course.classroom || "教室待课表接口提供"}</p>
																	<p>{course.teacherName || "--"}</p>
																	<div className="course-card-actions">
																		<button type="button" onClick={() => onCourseSign(course)} disabled={loading || signed || signingThisCourse} className="weekly-grid-course__action">{signed ? "已签到" : signingThisCourse ? "签到中..." : "点击签到"}</button>
																		{renderCourseNote(course)}
																	</div>
																</div>
															</article>;
														}))}
													</div>
												</div>
											) : <div className="clay-card rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-raised)] px-4 py-8 text-center text-sm text-[color:var(--green)]"><p>本周暂无课程数据</p>{queryAttempted ? <p className="mt-2 text-xs leading-5 text-[color:var(--muted)]">检查所选日期所在周是否为上课周，并确认学号与密码正确</p> : null}</div>
										) : filteredCourses.length === 0 ? (
											<div className="clay-card rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-raised)] px-4 py-8 text-center text-sm text-[color:var(--green)]">
												<p>当天暂无课程数据</p>
												{queryAttempted ? <p className="mt-2 text-xs leading-5 text-[color:var(--muted)]">{emptyHelpText}</p> : null}
											</div>
										) : (
											<div className="daily-schedule-wrap overflow-x-auto rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-raised)]">
												<div className="daily-schedule-header">
													<span>节次</span>
													{/* <span>{date} 当日课程</span> */}
												</div>
												<div className="daily-schedule-grid">
													{PERIODS.map((period) => (
														<div key={period.n} className="daily-schedule-period" style={{ gridRow: period.n }}>
															<strong>第 {period.n} 节</strong>
															<span>{period.t}</span>
														</div>
													))}
													{PERIODS.map((period) => <div key={`line-${period.n}`} className="daily-schedule-line" style={{ gridRow: period.n }} />)}
													{dailySchedule.scheduled.map(({ course, range }) => {
														const signed = course.signStatus === "1";
														const signingThisCourse = signingCourseUuid === course.uuid;
														return (
															<article key={`${course.id}-${course.uuid}`} style={{ gridRow: `${range.start} / ${range.end + 1}` }} className={`daily-schedule-course ${signed ? "daily-schedule-course--signed" : "daily-schedule-course--unsigned"}`}>
																<div className="flex items-start justify-between gap-2"><h3>{course.courseName || "--"}</h3><span>{signed ? "已签到" : "未签到"}</span></div>
																<p>{course.teacherName || "--"} · {course.classroom || "教室待课表接口提供"}</p>
																<p>{formatCoursePeriods(course)}</p>
																<div className="course-card-actions mt-3">
																	<button type="button" onClick={() => onCourseSign(course)} disabled={loading || signed || signingThisCourse} className="action-btn action-btn--primary min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60">{signingThisCourse ? "签到中..." : signed ? "已签到" : "签到"}</button>
																	{renderCourseNote(course)}
																</div>
															</article>
														);
													})}
												</div>
											</div>
										)}
										{unmatchedCourses.length > 0 ? (
											<section aria-label="未排入课表的课程" className="rounded-xl border border-[color:var(--line)] p-3 text-xs">
												<p className="text-[color:var(--muted)]">以下课程的上课时间无法匹配至标准节次</p>
												<ul className="mt-2 space-y-2">
													{unmatchedCourses.map((course, index) => (
														<li key={`${course.id}-${course.uuid}-${index}`} className="flex items-center justify-between gap-2">
															<span>{course.courseName || "未命名课程"}</span>
															{renderCourseNote(course)}
														</li>
													))}
												</ul>
											</section>
										) : null}

									</div>
								</div>
							</div>
							</section>
					</main>
			</div>
		</>
	);
}
