import { getWeekDates, mergeDuplicateCourseSessions } from "./schedule";
import type { CourseItem, DirectSignResponse, RawUpstreamCourseItem, UcasSession, WeekResponse, WeekScheduleDay } from "./types";

const LOGIN_URL = "https://iclass.ucas.edu.cn:8181/app/user/login.action";
const SCHEDULE_URL = "https://iclass.ucas.edu.cn:8181/app/course/get_stu_course_sched.action";
const SIGN_URL = "https://iclass.ucas.edu.cn:8181/app/course/stu_scan_sign.action";
const TIMESTAMP_URL = "https://iclass.ucas.edu.cn:8181/app/common/get_timestamp.do";

const LOGIN_UA = "student_5.0.1.2_android_12_20__110000";
const API_UA = "student_5.0.1.2_android_12_20_100000000000000_110000";

const DEFAULT_TIMEOUT_MS = 10000;
const TIMESTAMP_TIMEOUT_MS = 6000;
const DEFAULT_WEEK_CONCURRENCY = 4;

type LoginResponse = {
	STATUS?: string;
	result?: {
		id?: string;
		sessionId?: string;
	};
};

type ScheduleResponse = {
	STATUS?: string;
	result?: RawUpstreamCourseItem[];
};

type UpstreamSignResponse = {
	STATUS?: string;
	message?: string;
	msg?: string;
	ERRCODE?: string;
	ERRMSG?: string;
	result?: {
		stuSignId?: string;
		stuSignStatus?: string;
		msg?: string;
	};
};

type UpstreamTimestampResponse = {
	STATUS?: string;
	timestamp?: unknown;
};

export type UcasErrorStage = "login" | "schedule" | "sign" | "timestamp" | "request";

export class UcasApiError extends Error {
	status: number;
	code: string;
	stage: UcasErrorStage;

	constructor(status: number, code: string, message: string, stage: UcasErrorStage) {
		super(message);
		this.name = "UcasApiError";
		this.status = status;
		this.code = code;
		this.stage = stage;
	}
}

export function normalizeCourseSchedId(raw: string): string | null {
	const compact = raw.trim();
	if (!/^\d{7}$/.test(compact)) {
		return null;
	}
	return compact;
}

export function sanitizeCourse(item: RawUpstreamCourseItem): CourseItem {
	const locationFields = [
		item.classroom,
		item.classRoom,
		item.classroomName,
		item.classRoomName,
		item.location,
		item.place,
		item.address,
	];
	const classroom = locationFields.find((value) => typeof value === "string" && value.trim())?.trim() ?? "";
	const courseId = String(item.courseId ?? "").trim();

	return {
		id: item.id ?? "",
		uuid: item.uuid ?? "",
		courseId: /^[0-9]+$/.test(courseId) && courseId !== "0" ? courseId : undefined,
		courseName: item.courseName ?? "",
		teacherName: item.teacherName ?? "",
		classroom,
		weekDay: item.weekDay ?? "",
		classBeginTime: item.classBeginTime ?? "",
		classEndTime: item.classEndTime ?? "",
		signStatus: item.signStatus ?? "",
	};
}

function buildLoginBody(username: string, password: string): string {
	const verificationUrlTemplate =
		"http://iclass.ucas.edu.cn:88/ve/webservices/mobileCheck.shtml?method=mobileLogin&username=${0}&password=${1}&lx=${2}";

	return new URLSearchParams({
		phone: username,
		password,
		verificationType: "1",
		verificationUrl: verificationUrlTemplate,
		userLevel: "1",
	}).toString();
}

async function fetchJsonWithTimeout<T>(
	url: string,
	init: RequestInit,
	config: {
		timeoutMs: number;
		stage: UcasErrorStage;
		httpErrorCode: string;
		httpErrorLabel: string;
		badJsonCode: string;
		badJsonMessage: string;
		timeoutCode: string;
		timeoutMessage: string;
		networkCode: string;
		networkMessage: string;
	},
): Promise<T> {
	const abortController = new AbortController();
	const timeoutId = setTimeout(() => abortController.abort(), config.timeoutMs);

	try {
		const res = await fetch(url, {
			...init,
			cache: "no-store",
			signal: abortController.signal,
		});

		if (!res.ok) {
			throw new UcasApiError(502, config.httpErrorCode, `${config.httpErrorLabel}: ${res.status}`, config.stage);
		}

		try {
			return (await res.json()) as T;
		} catch {
			throw new UcasApiError(502, config.badJsonCode, config.badJsonMessage, config.stage);
		}
	} catch (error) {
		if (error instanceof UcasApiError) {
			throw error;
		}
		if (error instanceof Error && error.name === "AbortError") {
			throw new UcasApiError(504, config.timeoutCode, config.timeoutMessage, config.stage);
		}
		throw new UcasApiError(502, config.networkCode, config.networkMessage, config.stage);
	} finally {
		clearTimeout(timeoutId);
	}
}

export async function loginUcas(username: string, password: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<UcasSession> {
	const loginData = await fetchJsonWithTimeout<LoginResponse>(
		LOGIN_URL,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				"User-Agent": LOGIN_UA,
			},
			body: buildLoginBody(username, password),
		},
		{
			timeoutMs,
			stage: "login",
			httpErrorCode: "UPSTREAM_LOGIN_HTTP",
			httpErrorLabel: "登录接口HTTP异常",
			badJsonCode: "UPSTREAM_LOGIN_BAD_JSON",
			badJsonMessage: "登录接口返回非JSON",
			timeoutCode: "UPSTREAM_LOGIN_TIMEOUT",
			timeoutMessage: "登录接口请求超时",
			networkCode: "UPSTREAM_LOGIN_NETWORK",
			networkMessage: "登录接口网络异常",
		},
	);

	const sessionId = loginData?.result?.sessionId;
	const userId = loginData?.result?.id;

	if (loginData?.STATUS !== "0" || !sessionId || !userId) {
		throw new UcasApiError(401, "UPSTREAM_LOGIN_UNAUTHORIZED", "登录失败，请检查学号密码是否正确", "login");
	}

	return { userId, sessionId };
}

export async function fetchServerTimestamp(timeoutMs = TIMESTAMP_TIMEOUT_MS): Promise<number> {
	const url = `${TIMESTAMP_URL}?id=${Math.floor(Math.random() * 1000000)}`;
	const data = await fetchJsonWithTimeout<UpstreamTimestampResponse>(
		url,
		{
			method: "POST",
			headers: {
				"User-Agent": API_UA,
				Connection: "Keep-Alive",
			},
		},
		{
			timeoutMs,
			stage: "timestamp",
			httpErrorCode: "UPSTREAM_TIMESTAMP_HTTP",
			httpErrorLabel: "时间戳接口HTTP异常",
			badJsonCode: "UPSTREAM_TIMESTAMP_BAD_JSON",
			badJsonMessage: "时间戳接口返回非JSON",
			timeoutCode: "UPSTREAM_TIMESTAMP_TIMEOUT",
			timeoutMessage: "Failed to fetch server timestamp",
			networkCode: "UPSTREAM_TIMESTAMP_NETWORK",
			networkMessage: "Failed to fetch server timestamp",
		},
	);

	if (data.STATUS === "0" && typeof data.timestamp === "number" && Number.isFinite(data.timestamp)) {
		return data.timestamp;
	}

	throw new UcasApiError(502, "UPSTREAM_TIMESTAMP_INVALID", "Invalid server response", "timestamp");
}

export async function fetchDaySchedule(
	session: UcasSession,
	targetDate: string,
	options: { allowEmptyDay?: boolean; timeoutMs?: number } = {},
): Promise<CourseItem[]> {
	const { allowEmptyDay = false, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
	const scheduleUrl = `${SCHEDULE_URL}?id=${encodeURIComponent(session.userId)}&dateStr=${encodeURIComponent(targetDate)}`;

	const scheduleData = await fetchJsonWithTimeout<ScheduleResponse>(
		scheduleUrl,
		{
			method: "GET",
			headers: {
				sessionId: session.sessionId,
				"User-Agent": API_UA,
			},
		},
		{
			timeoutMs,
			stage: "schedule",
			httpErrorCode: "UPSTREAM_SCHEDULE_HTTP",
			httpErrorLabel: "课表接口HTTP异常",
			badJsonCode: "UPSTREAM_SCHEDULE_BAD_JSON",
			badJsonMessage: "课表接口返回非JSON",
			timeoutCode: "UPSTREAM_SCHEDULE_TIMEOUT",
			timeoutMessage: "课表接口请求超时",
			networkCode: "UPSTREAM_SCHEDULE_NETWORK",
			networkMessage: "课表接口网络异常",
		},
	);

	if (scheduleData?.STATUS !== "0" && allowEmptyDay) {
		// UCAS 对部分无课日会返回非 0 状态，而非成功的空数组。
		// 周课表应保留该日期，并将其展示为“当天无课程”。
		return [];
	}

	if (scheduleData?.STATUS !== "0") {
		throw new UcasApiError(502, "UPSTREAM_SCHEDULE_BAD_STATUS", "课表查询失败", "schedule");
	}

	return mergeDuplicateCourseSessions((scheduleData.result ?? []).map(sanitizeCourse), targetDate);
}

async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length);
	let nextIndex = 0;

	async function runWorker() {
		while (nextIndex < items.length) {
			const current = nextIndex;
			nextIndex += 1;
			results[current] = await worker(items[current]);
		}
	}

	const workerCount = Math.min(Math.max(1, concurrency), items.length);
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	return results;
}

export async function fetchWeekSchedule(
	session: UcasSession,
	anchorDate: string,
	options: { concurrency?: number; timeoutMs?: number } = {},
): Promise<WeekResponse> {
	const { concurrency = DEFAULT_WEEK_CONCURRENCY, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
	const dates = getWeekDates(anchorDate);

	const days: WeekScheduleDay[] = await mapWithConcurrency(dates, concurrency, async (targetDate) => {
		const courses = await fetchDaySchedule(session, targetDate, { allowEmptyDay: true, timeoutMs });
		return { date: targetDate, courses };
	});

	return {
		weekStart: dates[0],
		weekEnd: dates[6],
		total: days.reduce((sum, day) => sum + day.courses.length, 0),
		days,
	};
}

export type CourseSignOutcome = {
	status: number;
	body: DirectSignResponse;
	errCode: string;
};

export async function submitCourseSign(
	session: UcasSession,
	courseSchedId: string,
	timestamp: number,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<CourseSignOutcome> {
	const upstreamUrl = `${SIGN_URL}?courseSchedId=${encodeURIComponent(courseSchedId)}&timestamp=${timestamp}&id=${encodeURIComponent(session.userId)}`;

	const signData = await fetchJsonWithTimeout<UpstreamSignResponse>(
		upstreamUrl,
		{
			method: "GET",
			headers: {
				sessionId: session.sessionId,
				"User-Agent": API_UA,
			},
		},
		{
			timeoutMs,
			stage: "sign",
			httpErrorCode: "UPSTREAM_SIGN_HTTP",
			httpErrorLabel: "签到接口HTTP异常",
			badJsonCode: "UPSTREAM_SIGN_BAD_JSON",
			badJsonMessage: "签到接口返回非JSON",
			timeoutCode: "UPSTREAM_SIGN_TIMEOUT",
			timeoutMessage: "签到接口请求超时",
			networkCode: "UPSTREAM_SIGN_NETWORK",
			networkMessage: "签到接口网络异常",
		},
	);

	const upstreamStatus = signData?.STATUS ?? "";
	const stuSignId = signData?.result?.stuSignId ?? "";
	const stuSignStatus = signData?.result?.stuSignStatus ?? "";
	const upstreamMessage = signData?.result?.msg ?? signData?.ERRMSG ?? signData?.msg ?? signData?.message ?? "";
	const errCode = signData?.ERRCODE ?? "";

	if (upstreamStatus === "0" && stuSignStatus === "1") {
		return {
			status: 200,
			errCode,
			body: {
				success: true,
				message: "签到成功",
				upstreamStatus,
				result: { stuSignId, stuSignStatus },
			},
		};
	}

	if (upstreamStatus === "0" && stuSignStatus && stuSignStatus !== "1") {
		return {
			status: 409,
			errCode,
			body: {
				success: false,
				message: "签到请求已提交，但状态未完成",
				upstreamStatus,
				result: { stuSignId, stuSignStatus },
			},
		};
	}

	return {
		status: 400,
		errCode,
		body: {
			success: false,
			message: upstreamMessage || "签到失败，请稍后重试",
			upstreamStatus,
			result: { stuSignId, stuSignStatus },
		},
	};
}
