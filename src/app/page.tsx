"use client";

import { FormEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { AutoSignDialog } from "@/components/schedule/auto-sign-dialog";
import { CourseDetailDialog } from "@/components/schedule/course-detail-dialog";
import { DailyScheduleGrid } from "@/components/schedule/daily-schedule-grid";
import { QueryForm } from "@/components/schedule/query-form";
import { ThemeToggle } from "@/components/schedule/theme-toggle";
import { ToastNotification, type StatusKind, type ToastState } from "@/components/schedule/toast-notification";
import { UnmatchedCourses } from "@/components/schedule/unmatched-courses";
import { UpcomingCourseBar } from "@/components/schedule/upcoming-course-bar";
import { WeeklyScheduleGrid } from "@/components/schedule/weekly-schedule-grid";
import { useAutoSign } from "@/hooks/use-auto-sign";
import { useServerTimeOffset } from "@/hooks/use-server-time";
import {
	clearSavedCredentials,
	clearWeekScheduleCaches,
	formatCachedAt,
	readSavedCredentials,
	readWeekScheduleCache,
	saveCredentials,
	writeWeekScheduleCache,
} from "@/lib/client/storage";
import {
	attachScheduleDates,
	formatWeekday,
	getCoursePeriodRange,
	getCourseSignWindow,
	getTodayInputDate,
	getWeekStart,
	isWithinSignWindow,
	layoutDayCourses,
	mergeDuplicateCourseSessions,
	shiftInputDate,
	SIGN_TIMESTAMP_BUFFER_MS,
	summarizeScheduleHighlights,
	toDateInput,
	toYyyyMMdd,
} from "@/lib/ucas/schedule";
import type {
	CourseItem,
	DirectSignResponse,
	QueryResponse,
	ScheduleView,
	WeekResponse,
	WeekScheduleDay,
} from "@/lib/ucas/types";

const DEFAULT_TEST_USERNAME = (process.env.NEXT_PUBLIC_UCAS_TEST_USERNAME ?? "").trim();
const DEFAULT_TEST_PASSWORD = process.env.NEXT_PUBLIC_UCAS_TEST_PASSWORD ?? "";

const SCHEDULE_VIEWS = [
	{ value: "week", label: "周课表" },
	{ value: "day", label: "日课表" },
] as const;

function formatAccountChipLabel(account: string): string {
	const trimmed = account.trim();
	if (!trimmed) return "账号";
	return trimmed.replace(/@(?:mails\.)?ucas\.ac\.cn$/i, "");
}

type QueryOptions = {
	targetDate?: string;
	targetView?: ScheduleView;
	skipWeekCache?: boolean;
};

export default function Home() {
	const [username, setUsername] = useState(DEFAULT_TEST_USERNAME);
	const [password, setPassword] = useState(DEFAULT_TEST_PASSWORD);
	const [showPassword, setShowPassword] = useState(false);
	const [rememberCredentials, setRememberCredentials] = useState(false);
	const [queryCollapsed, setQueryCollapsed] = useState(false);
	const [date, setDate] = useState(getTodayInputDate);
	const [keyword, setKeyword] = useState("");
	const [courses, setCourses] = useState<CourseItem[]>([]);
	const [weeklyDays, setWeeklyDays] = useState<WeekScheduleDay[]>([]);
	const [scheduleOwner, setScheduleOwner] = useState("");
	const [scheduleView, setScheduleView] = useState<ScheduleView>("week");
	const [weekCacheUpdatedAt, setWeekCacheUpdatedAt] = useState<number | null>(null);
	const [queryFeedback, setQueryFeedback] = useState<ToastState | null>(null);
	const [toast, setToast] = useState<ToastState | null>(null);
	const [loading, setLoading] = useState(false);
	const [signingCourseUuid, setSigningCourseUuid] = useState("");
	const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
	const [autoSignOpen, setAutoSignOpen] = useState(false);
	const toastTimerRef = useRef<number | null>(null);

	const autoSign = useAutoSign();
	const { serverNowMs, getServerTimeOffset, getCachedServerNow } = useServerTimeOffset();
	const todayDate = useMemo(() => getTodayInputDate(new Date(serverNowMs)), [serverNowMs]);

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

	useEffect(() => {
		const saved = readSavedCredentials();
		if (!saved) return;
		setUsername(saved.username);
		setPassword(saved.password);
		setRememberCredentials(true);

		const initialWeekStart = getWeekStart(toYyyyMMdd(getTodayInputDate()));
		const cache = readWeekScheduleCache(saved.username, initialWeekStart);
		if (cache) {
			setScheduleOwner(saved.username);
			setCourses([]);
			setWeeklyDays(attachScheduleDates(cache.days));
			setWeekCacheUpdatedAt(cache.cachedAt);
			setQueryCollapsed(true);
			setQueryFeedback({
				kind: "success",
				message: `已自动载入本地缓存（${formatCachedAt(cache.cachedAt)}）`,
			});
		}
	}, []);

	useEffect(() => {
		if (!rememberCredentials || !username.trim() || !password) return;
		saveCredentials(username, password);
	}, [rememberCredentials, username, password]);

	useEffect(
		() => () => {
			if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
		},
		[],
	);

	const deferredKeyword = useDeferredValue(keyword);

	const filteredCourses = useMemo(() => {
		const word = deferredKeyword.trim().toLowerCase();
		if (!word) {
			return courses;
		}
		return courses.filter(
			(item) => item.courseName.toLowerCase().includes(word) || item.teacherName.toLowerCase().includes(word),
		);
	}, [courses, deferredKeyword]);

	const dailyLayout = useMemo(() => layoutDayCourses(filteredCourses), [filteredCourses]);

	const allLoadedCourses = useMemo(
		() => (scheduleView === "week" ? weeklyDays.flatMap((day) => day.courses) : courses),
		[scheduleView, weeklyDays, courses],
	);

	const selectedCourse = useMemo(() => {
		if (!selectedCourseKey) return null;
		return allLoadedCourses.find((course) => `${course.id}-${course.uuid}` === selectedCourseKey) ?? null;
	}, [allLoadedCourses, selectedCourseKey]);

	const highlightSummary = useMemo(
		() => summarizeScheduleHighlights(allLoadedCourses, date, serverNowMs),
		[allLoadedCourses, date, serverNowMs],
	);

	const hasCourses = courses.length > 0;
	const hasAnyLoadedSchedule = weeklyDays.length > 0 || courses.length > 0;
	const unmatchedCourses =
		scheduleView === "week"
			? weeklyDays.flatMap((day) => day.courses.filter((course) => !getCoursePeriodRange(course)))
			: dailyLayout.unmatched;
	const queryAttempted = queryFeedback !== null;
	const hasKeyword = keyword.trim().length > 0;
	const emptyHelpText = hasKeyword ? "可先清空筛选词，再查看全部课程" : "检查日期是否为上课日，并确认学号与密码正确";

	const scheduleTitle = useMemo(() => {
		if (scheduleView === "week") {
			const compactStart = weeklyDays.length >= 7 ? weeklyDays[0].date : getWeekStart(toYyyyMMdd(date));
			const startInput = toDateInput(compactStart);
			const endInput = weeklyDays.length >= 7 ? toDateInput(weeklyDays[6].date) : shiftInputDate(startInput, 6);
			const startYear = startInput.slice(0, 4);
			const endYear = endInput.slice(0, 4);
			return {
				primary: `${startInput.slice(5).replace("-", "/")} – ${endInput.slice(5).replace("-", "/")}`,
				secondary: startYear === endYear ? `${startYear} 年` : `${startYear}–${endYear}`,
			};
		}
		return {
			primary: `${date.slice(5).replace("-", " 月 ")} 日`,
			secondary: `${date.slice(0, 4)} · ${formatWeekday(toYyyyMMdd(date))}`,
		};
	}, [scheduleView, weeklyDays, date]);

	const fetchScheduleFromApi = async (
		safeUsername: string,
		safePassword: string,
		targetDate: string,
		targetView: ScheduleView,
	) => {
		const res = await fetch("/api/course-uuid/query", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				username: safeUsername,
				password: safePassword,
				date: toYyyyMMdd(targetDate),
				week: targetView === "week",
			}),
		});

		const data = (await res.json().catch(() => ({}))) as (QueryResponse | WeekResponse) & { message?: string };
		return { res, data };
	};

	const applyScheduleData = (
		safeUsername: string,
		targetView: ScheduleView,
		data: QueryResponse | WeekResponse,
	): number => {
		setScheduleOwner(safeUsername);
		if (targetView === "week") {
			const weekData = data as WeekResponse;
			const cachedDays = weekData.days ?? [];
			const mergedDays = attachScheduleDates(cachedDays);
			setCourses([]);
			setWeeklyDays(mergedDays);
			writeWeekScheduleCache(safeUsername, weekData.weekStart, cachedDays);
			setWeekCacheUpdatedAt(Date.now());
			return mergedDays.reduce((sum, day) => sum + day.courses.length, 0);
		}

		const dayData = data as QueryResponse;
		const mergedCourses = mergeDuplicateCourseSessions(dayData.courses ?? [], date);
		setWeeklyDays([]);
		setWeekCacheUpdatedAt(null);
		setCourses(mergedCourses);
		return mergedCourses.length;
	};

	const queryCourses = async (options: QueryOptions = {}) => {
		const targetDate = options.targetDate ?? date;
		const targetView = options.targetView ?? scheduleView;
		const skipWeekCache = options.skipWeekCache ?? false;
		const safeUsername = username.trim();
		const safePassword = password;

		const reportStatus = (kind: ToastState["kind"], message: string) => {
			setQueryFeedback({ kind, message });
			if (skipWeekCache) showToast(kind, message);
		};

		if (!safeUsername || !safePassword) {
			setQueryCollapsed(false);
			reportStatus("error", "请先输入学号和密码");
			return;
		}

		const compactDate = toYyyyMMdd(targetDate);
		const weekStart = getWeekStart(compactDate);

		if (targetView === "week" && !skipWeekCache) {
			const cache = readWeekScheduleCache(safeUsername, weekStart);
			if (cache) {
				setScheduleOwner(safeUsername);
				setCourses([]);
				setWeeklyDays(attachScheduleDates(cache.days));
				setWeekCacheUpdatedAt(cache.cachedAt);
				setQueryCollapsed(true);
				reportStatus("success", `已载入本地缓存（${formatCachedAt(cache.cachedAt)}）`);
				return;
			}
		}

		setLoading(true);
		reportStatus("loading", "正在查询课程…");

		try {
			const { res, data } = await fetchScheduleFromApi(safeUsername, safePassword, targetDate, targetView);

			if (!res.ok) {
				setCourses([]);
				setWeeklyDays([]);
				setWeekCacheUpdatedAt(null);
				setQueryCollapsed(false);
				reportStatus("error", data.message ?? "查询失败，请重试");
				return;
			}

			const total = applyScheduleData(safeUsername, targetView, data);
			setQueryCollapsed(true);
			reportStatus("success", targetView === "week" ? `已查询到本周 ${total} 门课程` : `已查询到当天 ${total} 门课程`);
		} catch {
			setCourses([]);
			setWeeklyDays([]);
			setWeekCacheUpdatedAt(null);
			setQueryCollapsed(false);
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

	const changeScheduleView = (nextView: ScheduleView) => {
		if (nextView === scheduleView) return;
		setScheduleView(nextView);
		setKeyword("");
		showToast("idle", "");

		const safeUsername = username.trim();
		const compactDate = toYyyyMMdd(date);

		if (nextView === "day") {
			const matchedDay = weeklyDays.find((day) => day.date === compactDate);
			if (matchedDay) {
				setCourses(matchedDay.courses);
				setQueryFeedback({ kind: "success", message: `已从本周课表载入当天 ${matchedDay.courses.length} 门课程` });
				return;
			}
			setCourses([]);
			if (safeUsername && password) {
				void queryCourses({ targetView: "day", targetDate: date });
			} else {
				setQueryFeedback(null);
			}
			return;
		}

		const targetWeekStart = getWeekStart(compactDate);
		if (weeklyDays.length >= 7 && weeklyDays[0]?.date === targetWeekStart) {
			setCourses([]);
			return;
		}

		if (safeUsername) {
			const cache = readWeekScheduleCache(safeUsername, targetWeekStart);
			if (cache) {
				setScheduleOwner(safeUsername);
				setCourses([]);
				setWeeklyDays(attachScheduleDates(cache.days));
				setWeekCacheUpdatedAt(cache.cachedAt);
				setQueryFeedback({ kind: "success", message: `已载入本地缓存（${formatCachedAt(cache.cachedAt)}）` });
				return;
			}
		}

		setCourses([]);
		setWeeklyDays([]);
		setWeekCacheUpdatedAt(null);
		if (safeUsername && password) {
			void queryCourses({ targetView: "week", targetDate: date });
		} else {
			setQueryFeedback(null);
		}
	};

	const navigateDate = (nextDate: string) => {
		setDate(nextDate);
		if (username.trim() && password) {
			void queryCourses({ targetDate: nextDate, targetView: scheduleView });
		}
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
		setQueryCollapsed(false);
		updateActionStatus("info", "已清除本机保存的账号和密码");
	};

	const refreshCoursesAfterSign = async (): Promise<{ ok: true; total: number } | { ok: false }> => {
		const safeUsername = username.trim();
		try {
			const { res, data } = await fetchScheduleFromApi(safeUsername, password, date, scheduleView);
			if (!res.ok) {
				return { ok: false };
			}
			const total = applyScheduleData(safeUsername, scheduleView, data);
			return { ok: true, total };
		} catch {
			return { ok: false };
		}
	};

	const onCourseSign = async (course: CourseItem) => {
		const safeUsername = username.trim();
		if (!safeUsername || !password) {
			setQueryCollapsed(false);
			updateActionStatus("error", "请先输入学号和密码");
			return;
		}

		const signWindow = getCourseSignWindow(course, date);
		if (!signWindow) {
			updateActionStatus("error", "课程时间信息异常，暂不支持直接签到");
			return;
		}
		if (!isWithinSignWindow(signWindow, getCachedServerNow())) {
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
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					username: safeUsername,
					password,
					courseSchedId: course.id,
					timestamp: signTimestamp,
				}),
			});

			const data = (await res.json().catch(() => ({}))) as Partial<DirectSignResponse>;

			if (!res.ok || !data.success) {
				updateActionStatus("error", data.message ?? "签到失败，请稍后重试");
				return;
			}

			const signIdText = data.result?.stuSignId ? `（签到记录 ${data.result.stuSignId}）` : "";
			const refreshed = await refreshCoursesAfterSign();
			if (refreshed.ok) {
				updateActionStatus("success", `${data.message ?? "签到成功"}${signIdText}，课程状态已刷新`);
			} else {
				updateActionStatus("info", `${data.message ?? "签到成功"}${signIdText}，但课程状态刷新失败，请手动查询`);
			}
		} catch {
			updateActionStatus("error", "网络异常，签到请求未完成");
		} finally {
			setSigningCourseUuid("");
		}
	};

	const stepDays = scheduleView === "week" ? 7 : 1;
	const activeAccount = scheduleOwner || username.trim();

	return (
		<div className="course-app">
			<main className="course-shell">
				<ToastNotification toast={toast} onClose={() => setToast(null)} />

				<header className="course-masthead">
					<a href="#main-content" className="sr-only focus:not-sr-only skip-link">
						跳到主要内容
					</a>
					<div className="course-masthead__brand">
						<span className="course-masthead__mark" aria-hidden="true">
							UCAS
						</span>
						<div>
							<h1>课程签到</h1>
							<p className="course-masthead__school">中国科学院大学</p>
						</div>
					</div>
					<div className="course-masthead__controls">
						<button
							type="button"
							className={`account-chip autosign-pill ${autoSign.status?.state.authFailed ? "autosign-pill--error" : autoSign.authenticated && autoSign.status?.config.enabled ? "autosign-pill--active" : ""}`}
							onClick={() => setAutoSignOpen(true)}
						>
							<span
								className={`autosign-pill__dot ${autoSign.status?.state.authFailed ? "autosign-pill__dot--error" : autoSign.authenticated && autoSign.status?.config.enabled ? "autosign-pill__dot--on" : ""}`}
								aria-hidden="true"
							/>
							<span>
								自动签到
								{autoSign.authenticated
									? autoSign.status?.state.authFailed
										? " · 熔断"
										: autoSign.status?.config.enabled
											? ` · ${autoSign.enabledCourseCount}门`
											: " · 关"
									: ""}
							</span>
						</button>
						{hasAnyLoadedSchedule ? (
							<button
								type="button"
								className={`account-chip ${!queryCollapsed ? "account-chip--active" : ""}`}
								aria-expanded={!queryCollapsed}
								onClick={() => setQueryCollapsed((prev) => !prev)}
							>
								<span className="account-chip__dot" aria-hidden="true" />
								<span className="account-chip__text numeric-tabular" title={activeAccount || undefined}>
									{formatAccountChipLabel(activeAccount)}
								</span>
								<span className="account-chip__caret" aria-hidden="true">
									{queryCollapsed ? "▾" : "▴"}
								</span>
							</button>
						) : null}
						<ThemeToggle />
					</div>
				</header>

				<section id="main-content" className="course-workspace">
					<QueryForm
						scheduleView={scheduleView}
						username={username}
						password={password}
						showPassword={showPassword}
						rememberCredentials={rememberCredentials}
						date={date}
						loading={loading}
						collapsed={queryCollapsed}
						canCollapse={hasAnyLoadedSchedule}
						queryFeedback={queryFeedback}
						onUsernameChange={setUsername}
						onPasswordChange={setPassword}
						onToggleShowPassword={() => setShowPassword((visible) => !visible)}
						onRememberCredentialsChange={onRememberCredentialsChange}
						onClearSavedCredentials={onClearSavedCredentials}
						onDateChange={setDate}
						onToggleCollapsed={() => setQueryCollapsed((prev) => !prev)}
						onSubmit={onSubmit}
					/>

					{hasAnyLoadedSchedule ? (
						<UpcomingCourseBar
							summary={highlightSummary}
							loading={loading}
							signingCourseUuid={signingCourseUuid}
							onCourseSign={onCourseSign}
						/>
					) : null}

					<div className="course-timetable-card course-timetable">
						<div className="schedule-section">
							<div className="schedule-toolbar">
								<div className="schedule-toolbar__heading">
									<h2 className="numeric-tabular">{scheduleTitle.primary}</h2>
									<span className="schedule-toolbar__year">{scheduleTitle.secondary}</span>
								</div>

								<div className="schedule-toolbar__views">
									<div className="view-segmented" role="radiogroup" aria-label="课表视图">
										{SCHEDULE_VIEWS.map((option) => {
											const checked = scheduleView === option.value;
											return (
												<button
													key={option.value}
													type="button"
													role="radio"
													aria-checked={checked}
													className={`view-segmented__option ${checked ? "view-segmented__option--active" : ""}`}
													onClick={() => changeScheduleView(option.value)}
												>
													{option.label}
												</button>
											);
										})}
									</div>
								</div>

								<div
									className="schedule-nav-group schedule-toolbar__nav"
									role="group"
									aria-label={scheduleView === "week" ? "切换周次" : "切换日期"}
								>
									<button
										type="button"
										className="schedule-nav-btn"
										disabled={loading}
										aria-label={scheduleView === "week" ? "上一周" : "前一天"}
										onClick={() => navigateDate(shiftInputDate(date, -stepDays))}
									>
										‹
									</button>
									<button
										type="button"
										className="schedule-nav-btn schedule-nav-btn--today"
										disabled={loading}
										onClick={() => navigateDate(todayDate)}
									>
										{scheduleView === "week" ? "本周" : "今天"}
									</button>
									<button
										type="button"
										className="schedule-nav-btn"
										disabled={loading}
										aria-label={scheduleView === "week" ? "下一周" : "后一天"}
										onClick={() => navigateDate(shiftInputDate(date, stepDays))}
									>
										›
									</button>
								</div>

								<div className="schedule-toolbar__ops">
									{scheduleView === "day" && hasCourses ? (
										<input
											className="focus-ring input-surface schedule-filter-input"
											name="courseFilter"
											aria-label="筛选课程"
											value={keyword}
											onChange={(e) => setKeyword(e.target.value)}
											placeholder="筛选课程 / 教师"
										/>
									) : null}

									<button
										type="button"
										className="course-quiet-button"
										disabled={loading}
										title={weekCacheUpdatedAt ? `上次同步 ${formatCachedAt(weekCacheUpdatedAt)}` : "刷新课表"}
										onClick={() =>
											void queryCourses({
												targetView: scheduleView,
												targetDate: date,
												skipWeekCache: true,
											})
										}
									>
										{loading ? "同步中…" : "刷新"}
									</button>

									{scheduleView === "week" && weekCacheUpdatedAt ? (
										<button
											type="button"
											className="course-text-button"
											onClick={onClearWeekCache}
											title={`当前缓存于 ${formatCachedAt(weekCacheUpdatedAt)}`}
										>
											清缓存
										</button>
									) : null}
								</div>
							</div>

							<div className="schedule-body">
								{scheduleView === "week" ? (
									<WeeklyScheduleGrid
										weeklyDays={weeklyDays}
										account={scheduleOwner}
										selectedDate={date}
										todayDate={todayDate}
										nowMs={serverNowMs}
										loading={loading}
										signingCourseUuid={signingCourseUuid}
										queryAttempted={queryAttempted}
										isAutoSignEnabled={autoSign.authenticated ? autoSign.isCourseEnabled : undefined}
										onCourseSign={onCourseSign}
										onCourseSelect={(course) => setSelectedCourseKey(`${course.id}-${course.uuid}`)}
									/>
								) : (
									<DailyScheduleGrid
										positioned={dailyLayout.positioned}
										totalFilteredCount={filteredCourses.length}
										account={scheduleOwner}
										selectedDate={date}
										todayDate={todayDate}
										nowMs={serverNowMs}
										loading={loading}
										signingCourseUuid={signingCourseUuid}
										queryAttempted={queryAttempted}
										emptyHelpText={emptyHelpText}
										isAutoSignEnabled={autoSign.authenticated ? autoSign.isCourseEnabled : undefined}
										onCourseSign={onCourseSign}
										onCourseSelect={(course) => setSelectedCourseKey(`${course.id}-${course.uuid}`)}
									/>
								)}
								<UnmatchedCourses
									courses={unmatchedCourses}
									onCourseSelect={(course) => setSelectedCourseKey(`${course.id}-${course.uuid}`)}
								/>
							</div>

							{hasAnyLoadedSchedule ? (
								<p className="schedule-footnote">点击任意课程卡片可查看完整授课教师、签到窗口与编辑课程备注。</p>
							) : null}
						</div>
					</div>
				</section>

				{selectedCourse ? (
					<CourseDetailDialog
						key={`${selectedCourse.id}-${selectedCourse.uuid}`}
						course={selectedCourse}
						account={scheduleOwner}
						fallbackDate={date}
						nowMs={serverNowMs}
						loading={loading}
						signingCourseUuid={signingCourseUuid}
						autoSignUnlocked={autoSign.authenticated}
						autoSignEnabled={autoSign.isCourseEnabled(selectedCourse)}
						autoSignBusy={autoSign.busy}
						onToggleAutoSign={(course, enabled) => {
							void autoSign.toggleCourse(course, enabled).then((res) => {
								if (!res.ok) {
									updateActionStatus("error", res.message ?? "更新自动签到规则失败");
								} else {
									updateActionStatus(
										"success",
										enabled ? `已将「${course.courseName}」加入自动签到` : `已取消「${course.courseName}」自动签到`,
									);
								}
							});
						}}
						onCourseSign={onCourseSign}
						onClose={() => setSelectedCourseKey(null)}
					/>
				) : null}

				{autoSignOpen ? (
					<AutoSignDialog
						initialized={autoSign.initialized}
						authenticated={autoSign.authenticated}
						status={autoSign.status}
						busy={autoSign.busy}
						availableCourses={allLoadedCourses}
						currentUsername={username}
						currentPassword={password}
						onUnlockOrSetup={autoSign.unlockOrSetup}
						onLock={autoSign.lock}
						onChangePasscode={autoSign.changePasscode}
						onUpdateConfig={autoSign.updateConfig}
						onToggleCourse={autoSign.toggleCourse}
						onRunNow={autoSign.runNow}
						onTestFeishu={autoSign.testFeishu}
						onRefresh={autoSign.refreshStatus}
						onClose={() => setAutoSignOpen(false)}
					/>
				) : null}
			</main>
		</div>
	);
}
