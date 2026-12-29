import type { CourseIdentity, CourseItem, CoursePeriodRange, WeekScheduleDay } from "./types";

export const UCAS_TIMEZONE = "Asia/Shanghai";

// UCAS 的 get_timestamp.do 与 stu_scan_sign.action 运行在不同服务器上，
// 两者时钟偏差约 3.5s。校准对齐了 timestamp API，需要减去缓冲才能被 sign API 接受。
export const SIGN_TIMESTAMP_BUFFER_MS = 3 * 1000;
export const SIGN_WINDOW_LEAD_MS = 30 * 60 * 1000;

export const PERIODS = [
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
	{ n: 13, t: "21:05-21:50" },
] as const;

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function normalizeDateToYyyyMMdd(input: string): string | null {
	const compact = input.replace(/-/g, "").trim();
	if (!/^\d{8}$/.test(compact)) {
		return null;
	}
	return compact;
}

export function toYyyyMMdd(dateInput: string): string {
	return dateInput.replace(/-/g, "");
}

export function toDateInput(compactDate: string): string {
	return `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`;
}

function parseCompactDateUtcNoon(compactDate: string): Date {
	const year = Number(compactDate.slice(0, 4));
	const month = Number(compactDate.slice(4, 6)) - 1;
	const day = Number(compactDate.slice(6, 8));
	return new Date(Date.UTC(year, month, day, 12, 0, 0));
}

function formatUtcDateCompact(date: Date): string {
	const yyyy = date.getUTCFullYear();
	const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(date.getUTCDate()).padStart(2, "0");
	return `${yyyy}${mm}${dd}`;
}

export function shiftInputDate(dateInput: string, deltaDays: number): string {
	const compact = normalizeDateToYyyyMMdd(dateInput);
	if (!compact) {
		return dateInput;
	}
	const base = parseCompactDateUtcNoon(compact);
	base.setUTCDate(base.getUTCDate() + deltaDays);
	return toDateInput(formatUtcDateCompact(base));
}

export function getTodayInputDate(now = new Date()): string {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: UCAS_TIMEZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(now);

	const year = parts.find((part) => part.type === "year")?.value;
	const month = parts.find((part) => part.type === "month")?.value;
	const day = parts.find((part) => part.type === "day")?.value;

	if (year && month && day) {
		return `${year}-${month}-${day}`;
	}

	const offset = now.getTimezoneOffset() * 60000;
	return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function getBeijingMinutesOfDay(nowMs: number): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: UCAS_TIMEZONE,
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).formatToParts(new Date(nowMs));

	const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
	const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
	return (hour === 24 ? 0 : hour) * 60 + minute;
}

export function getCurrentPeriodNumber(nowMs: number): number | null {
	const nowMinutes = getBeijingMinutesOfDay(nowMs);
	for (const period of PERIODS) {
		const [start, end] = period.t.split("-").map(parseClockToMinutes);
		if (nowMinutes >= start && nowMinutes <= end) {
			return period.n;
		}
	}
	return null;
}

export function formatBeijingClockHM(date: Date): string {
	return new Intl.DateTimeFormat("zh-CN", {
		timeZone: UCAS_TIMEZONE,
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(date);
}

export function formatMinutesLabel(minutes: number): string {
	const safe = Math.max(1, Math.ceil(minutes));
	if (safe < 60) {
		return `${safe} 分钟`;
	}
	const hours = Math.floor(safe / 60);
	const rest = safe % 60;
	return rest > 0 ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

export function getWeekDates(compactDate: string): string[] {
	const base = parseCompactDateUtcNoon(compactDate);
	const mondayOffset = (base.getUTCDay() + 6) % 7;
	base.setUTCDate(base.getUTCDate() - mondayOffset);

	return Array.from({ length: 7 }, (_, index) => {
		const current = new Date(base.getTime());
		current.setUTCDate(base.getUTCDate() + index);
		return formatUtcDateCompact(current);
	});
}

export function getWeekStart(compactDate: string): string {
	return getWeekDates(compactDate)[0];
}

export function formatWeekday(compactDate: string): string {
	const value = parseCompactDateUtcNoon(compactDate);
	return WEEKDAY_LABELS[value.getUTCDay()] ?? "";
}

export function attachScheduleDates(days: WeekScheduleDay[]): WeekScheduleDay[] {
	return days.map((day) => {
		const dayInput = toDateInput(day.date);
		const dated = day.courses.map((course) => ({ ...course, scheduleDate: dayInput }));
		return {
			...day,
			courses: mergeDuplicateCourseSessions(dated, dayInput),
		};
	});
}

export function parseClockToMinutes(value: string): number {
	const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
	if (!match) {
		return 0;
	}
	return Number(match[1]) * 60 + Number(match[2]);
}

export function getCoursePeriodRange(course: Pick<CourseItem, "classBeginTime" | "classEndTime">): CoursePeriodRange | null {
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

export function formatCoursePeriods(course: Pick<CourseItem, "classBeginTime" | "classEndTime">): string {
	const range = getCoursePeriodRange(course);
	if (!range) {
		return "--";
	}

	const first = PERIODS[range.start - 1];
	const last = PERIODS[range.end - 1];
	const startTime = first.t.split("-")[0];
	const endTime = last.t.split("-")[1];
	const lesson = first.n === last.n ? `第 ${first.n} 节` : `第 ${first.n}-${last.n} 节`;
	return `${lesson} (${startTime}–${endTime})`;
}

export function extractClockTime(value: string): string | null {
	if (!value) {
		return null;
	}
	const timeMatch = value.match(/(\d{2}:\d{2}(?::\d{2})?)$/);
	if (!timeMatch) {
		return null;
	}
	return timeMatch[1].length === 5 ? `${timeMatch[1]}:00` : timeMatch[1];
}

export function buildBeijingDateTime(dateInput: string, clockTime: string | null): Date | null {
	if (!clockTime) {
		return null;
	}

	const parsed = new Date(`${dateInput}T${clockTime}+08:00`);
	if (Number.isNaN(parsed.getTime())) {
		return null;
	}
	return parsed;
}

export type CourseSignWindow = {
	classBegin: Date;
	classEnd: Date;
	openAt: Date;
	closeAt: Date;
};

export function getCourseSignWindow(
	course: Pick<CourseItem, "classBeginTime" | "classEndTime" | "scheduleDate">,
	fallbackDateInput: string,
	leadMs = SIGN_WINDOW_LEAD_MS,
): CourseSignWindow | null {
	const courseDate = course.scheduleDate ?? fallbackDateInput;
	const classBegin = buildBeijingDateTime(courseDate, extractClockTime(course.classBeginTime));
	const classEnd = buildBeijingDateTime(courseDate, extractClockTime(course.classEndTime));
	if (!classBegin || !classEnd) {
		return null;
	}

	return {
		classBegin,
		classEnd,
		openAt: new Date(classBegin.getTime() - leadMs),
		closeAt: classEnd,
	};
}

export function isWithinSignWindow(window: Pick<CourseSignWindow, "openAt" | "closeAt">, nowMs: number): boolean {
	return nowMs >= window.openAt.getTime() && nowMs <= window.closeAt.getTime();
}

export type CourseSignPhase = "signed" | "open" | "upcoming" | "ended" | "unknown";

export type CourseSignStatus = {
	phase: CourseSignPhase;
	courseDate: string;
	window: CourseSignWindow | null;
	minutesUntilOpen?: number;
	minutesUntilClose?: number;
};

export function getCourseSignStatus(
	course: Pick<CourseItem, "signStatus" | "classBeginTime" | "classEndTime" | "scheduleDate">,
	fallbackDateInput: string,
	nowMs: number,
): CourseSignStatus {
	const courseDate = course.scheduleDate ?? fallbackDateInput;
	const window = getCourseSignWindow(course, fallbackDateInput);

	if (course.signStatus === "1") {
		return { phase: "signed", courseDate, window };
	}
	if (!window) {
		return { phase: "unknown", courseDate, window: null };
	}

	const openMs = window.openAt.getTime();
	const closeMs = window.closeAt.getTime();

	if (nowMs >= openMs && nowMs <= closeMs) {
		return {
			phase: "open",
			courseDate,
			window,
			minutesUntilClose: (closeMs - nowMs) / 60000,
		};
	}

	if (nowMs < openMs) {
		return {
			phase: "upcoming",
			courseDate,
			window,
			minutesUntilOpen: (openMs - nowMs) / 60000,
		};
	}

	return { phase: "ended", courseDate, window };
}

export type HighlightScheduleSummary = {
	todayDate: string;
	todayTotal: number;
	todaySigned: number;
	openCourses: Array<{ course: CourseItem; status: CourseSignStatus }>;
	nextTodayCourse: { course: CourseItem; status: CourseSignStatus } | null;
};

export function summarizeScheduleHighlights(
	courses: CourseItem[],
	fallbackDateInput: string,
	nowMs: number,
): HighlightScheduleSummary {
	const todayDate = getTodayInputDate(new Date(nowMs));
	const openCourses: Array<{ course: CourseItem; status: CourseSignStatus }> = [];
	const upcomingToday: Array<{ course: CourseItem; status: CourseSignStatus }> = [];
	let todayTotal = 0;
	let todaySigned = 0;

	for (const course of courses) {
		const status = getCourseSignStatus(course, fallbackDateInput, nowMs);
		if (status.courseDate === todayDate) {
			todayTotal += 1;
			if (status.phase === "signed") {
				todaySigned += 1;
			}
		}

		if (status.phase === "open") {
			openCourses.push({ course, status });
		} else if (status.phase === "upcoming" && status.courseDate === todayDate) {
			upcomingToday.push({ course, status });
		}
	}

	const sortByBegin = (
		a: { status: CourseSignStatus },
		b: { status: CourseSignStatus },
	) => (a.status.window?.classBegin.getTime() ?? 0) - (b.status.window?.classBegin.getTime() ?? 0);

	openCourses.sort(sortByBegin);
	upcomingToday.sort(sortByBegin);

	return {
		todayDate,
		todayTotal,
		todaySigned,
		openCourses,
		nextTodayCourse: upcomingToday[0] ?? null,
	};
}

/**
 * 每节次课的 id / uuid 都会变化，跨周识别同一门课需使用 courseId，
 * 缺失时回退到课程名 + 教师名（与本地备注的存储键保持一致）。
 */
export function getCourseStableKeyParts(course: CourseIdentity): string[] {
	return course.courseId ? ["course", course.courseId] : ["name", course.courseName.trim(), course.teacherName.trim()];
}

export function getCourseRuleKey(course: CourseIdentity): string {
	return JSON.stringify(getCourseStableKeyParts(course));
}

export type FormattedTeachers = {
	short: string;
	full: string;
	list: string[];
};

/**
 * 清理并格式化授课教师名单：去重，卡片内最多展示前 2 位，完整名单供详情弹窗与悬停提示展示。
 */
export function formatTeacherNames(raw: string | undefined, maxVisible = 2): FormattedTeachers {
	const cleaned = String(raw ?? "").trim();
	if (!cleaned) {
		return { short: "", full: "", list: [] };
	}

	const unique: string[] = [];
	const seen = new Set<string>();
	for (const part of cleaned.split(/[,，、;/\n]+/)) {
		const name = part.trim();
		if (name && !seen.has(name)) {
			seen.add(name);
			unique.push(name);
		}
	}

	if (unique.length === 0) {
		return { short: "", full: "", list: [] };
	}

	const full = unique.join("、");
	const short =
		unique.length <= maxVisible ? full : `${unique.slice(0, maxVisible).join("、")} 等${unique.length}人`;

	return { short, full, list: unique };
}

export type PositionedCourse = {
	course: CourseItem;
	range: CoursePeriodRange;
	laneIndex: number;
	laneCount: number;
};

function buildSessionMergeKey(course: CourseItem, fallbackDate = ""): string {
	const datePart = course.scheduleDate ?? fallbackDate;
	const namePart = course.courseName.trim().toLowerCase();
	const beginPart = extractClockTime(course.classBeginTime) ?? course.classBeginTime.trim();
	const endPart = extractClockTime(course.classEndTime) ?? course.classEndTime.trim();

	if (namePart && beginPart && endPart) {
		return `${datePart}|${namePart}|${beginPart}|${endPart}`;
	}
	if (course.id) {
		return `${datePart}|id:${course.id}`;
	}
	if (course.uuid) {
		return `${datePart}|uuid:${course.uuid}`;
	}
	return `${datePart}|raw:${namePart}|${beginPart}|${endPart}|${course.teacherName}`;
}

/**
 * UCAS 课表接口会将同一节多位教师合上的课程拆成多条记录（仅 teacherName 不同）。
 * 按「日期 + 课程名 + 起止时间」合并为单条课程并去重汇总教师名单，避免卡片重复或重叠。
 */
export function mergeDuplicateCourseSessions(courses: CourseItem[], fallbackDate = ""): CourseItem[] {
	const mergedOrder: string[] = [];
	const groups = new Map<string, CourseItem[]>();

	for (const course of courses) {
		const key = buildSessionMergeKey(course, fallbackDate);
		const existing = groups.get(key);
		if (existing) {
			existing.push(course);
		} else {
			mergedOrder.push(key);
			groups.set(key, [course]);
		}
	}

	return mergedOrder.map((key) => {
		const items = groups.get(key)!;
		if (items.length === 1) {
			return items[0];
		}

		// 优先保留已签到的主记录，其次保留第一条带有效 id/uuid 的记录
		const primary =
			items.find((item) => item.signStatus === "1") ??
			items.find((item) => item.id && item.uuid) ??
			items[0];

		const teacherNames = formatTeacherNames(
			items
				.map((item) => item.teacherName)
				.filter(Boolean)
				.join("、"),
			100,
		);

		const classroom = items.find((item) => item.classroom.trim())?.classroom.trim() ?? primary.classroom;
		const courseId = items.find((item) => item.courseId)?.courseId ?? primary.courseId;
		const signStatus = items.some((item) => item.signStatus === "1") ? "1" : primary.signStatus;

		return {
			...primary,
			courseId,
			classroom,
			teacherName: teacherNames.full || primary.teacherName,
			signStatus,
		};
	});
}

/**
 * 为同一天内存在节次重叠的课程分配并排分列（类似日历视图），避免 CSS Grid 叠压覆盖。
 */
export function layoutDayCourses(courses: CourseItem[]): {
	positioned: PositionedCourse[];
	unmatched: CourseItem[];
} {
	const deduplicated = mergeDuplicateCourseSessions(courses);
	const scheduled: Array<{ course: CourseItem; range: CoursePeriodRange }> = [];
	const unmatched: CourseItem[] = [];

	for (const course of deduplicated) {
		const range = getCoursePeriodRange(course);
		if (range) {
			scheduled.push({ course, range });
		} else {
			unmatched.push(course);
		}
	}

	scheduled.sort(
		(a, b) =>
			a.range.start - b.range.start ||
			b.range.end - a.range.end ||
			a.course.courseName.localeCompare(b.course.courseName, "zh-CN"),
	);

	// 划分相互重叠的连通簇
	const clusters: Array<Array<{ course: CourseItem; range: CoursePeriodRange }>> = [];
	let currentCluster: Array<{ course: CourseItem; range: CoursePeriodRange }> = [];
	let clusterMaxEnd = -1;

	for (const item of scheduled) {
		if (currentCluster.length === 0) {
			currentCluster = [item];
			clusterMaxEnd = item.range.end;
		} else if (item.range.start <= clusterMaxEnd) {
			currentCluster.push(item);
			clusterMaxEnd = Math.max(clusterMaxEnd, item.range.end);
		} else {
			clusters.push(currentCluster);
			currentCluster = [item];
			clusterMaxEnd = item.range.end;
		}
	}
	if (currentCluster.length > 0) {
		clusters.push(currentCluster);
	}

	const positioned: PositionedCourse[] = [];

	for (const cluster of clusters) {
		const laneEndPeriod: number[] = [];
		const assigned: Array<{ course: CourseItem; range: CoursePeriodRange; laneIndex: number }> = [];

		for (const item of cluster) {
			let chosenLane = laneEndPeriod.findIndex((endPeriod) => endPeriod < item.range.start);
			if (chosenLane === -1) {
				chosenLane = laneEndPeriod.length;
				laneEndPeriod.push(item.range.end);
			} else {
				laneEndPeriod[chosenLane] = item.range.end;
			}
			assigned.push({ ...item, laneIndex: chosenLane });
		}

		const laneCount = Math.max(1, laneEndPeriod.length);
		for (const entry of assigned) {
			positioned.push({
				course: entry.course,
				range: entry.range,
				laneIndex: entry.laneIndex,
				laneCount,
			});
		}
	}

	return { positioned, unmatched };
}

