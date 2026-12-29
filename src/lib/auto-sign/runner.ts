import crypto from "node:crypto";
import {
	fetchDaySchedule,
	fetchServerTimestamp,
	loginUcas,
	normalizeCourseSchedId,
	submitCourseSign,
	UcasApiError,
} from "@/lib/ucas/client";
import {
	formatBeijingClockHM,
	formatCoursePeriods,
	formatTeacherNames,
	getCourseRuleKey,
	getCourseSignWindow,
	getTodayInputDate,
	isWithinSignWindow,
	toYyyyMMdd,
} from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";
import { sendFeishuNotice } from "./notify";
import { readDecryptedSecrets } from "./secrets";
import { readAutoSignConfig, readAutoSignState, updateAutoSignState } from "./store";
import type {
	AutoSignCourseRule,
	AutoSignLogEntry,
	AutoSignRunOutcome,
	AutoSignTrigger,
} from "./types";

const SCHEDULE_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const PRIMARY_TIMESTAMP_BUFFER_MS = 4000;
const FALLBACK_TIMESTAMP_BUFFER_MS = 6000;
const LATE_PENDING_ALERT_AFTER_BEGIN_MS = 15 * 60 * 1000;

let activeRunPromise: Promise<AutoSignRunOutcome> | null = null;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function matchesEnabledCourses(course: CourseItem, rules: AutoSignCourseRule[]): boolean {
	if (rules.length === 0) return false;
	const key = getCourseRuleKey(course);
	return rules.some((rule) => {
		if (rule.key === key) return true;
		if (rule.courseId && course.courseId && rule.courseId === course.courseId) return true;
		return false;
	});
}

function findDueCourses(
	schedule: CourseItem[],
	todayDate: string,
	rules: AutoSignCourseRule[],
	signedSchedIds: readonly string[],
	leadMinutes: number,
	nowMs: number,
): Array<{ course: CourseItem; classBeginMs: number }> {
	const signedSet = new Set(signedSchedIds);
	const leadMs = leadMinutes * 60 * 1000;
	const due: Array<{ course: CourseItem; classBeginMs: number }> = [];

	for (const course of schedule) {
		if (!matchesEnabledCourses(course, rules)) continue;
		if (course.signStatus === "1") continue;
		if (course.id && signedSet.has(course.id)) continue;

		const window = getCourseSignWindow(course, todayDate, leadMs);
		if (!window) continue;
		if (!isWithinSignWindow(window, nowMs)) continue;

		due.push({ course, classBeginMs: window.classBegin.getTime() });
	}

	due.sort((a, b) => a.classBeginMs - b.classBeginMs);
	return due;
}

function createLogEntry(entry: Omit<AutoSignLogEntry, "id" | "at">): AutoSignLogEntry {
	return {
		id: crypto.randomUUID(),
		at: new Date().toISOString(),
		...entry,
	};
}

async function executeAutoSign(trigger: AutoSignTrigger): Promise<AutoSignRunOutcome> {
	const ranAt = new Date().toISOString();
	const todayDate = getTodayInputDate();
	const config = await readAutoSignConfig();
	const state = await readAutoSignState();

	const finishSkipped = async (reason: string, authFailed = false): Promise<AutoSignRunOutcome> => {
		await updateAutoSignState((current) => ({
			...current,
			lastRunAt: ranAt,
			lastRunSummary: reason,
		}));
		return {
			ok: !authFailed,
			skipped: true,
			reason,
			attempted: 0,
			succeeded: 0,
			pending: 0,
			failed: 0,
			authFailed,
			ranAt,
		};
	};

	const secrets = await readDecryptedSecrets();
	const username = secrets.ucasUsername;
	const password = secrets.ucasPassword;
	if (!username || !password) {
		return finishSkipped("尚未在自动签到面板中保存 UCAS 账号密码");
	}

	if (state.authFailed) {
		return finishSkipped("已触发 401 登录熔断，请检查服务器密码后在面板重置熔断", true);
	}

	if (trigger === "timer" && !config.enabled) {
		return finishSkipped("自动签到总开关未开启");
	}

	if (trigger === "timer" && config.pausedDate === todayDate) {
		return finishSkipped(`今日（${todayDate}）已设置临时暂停`);
	}

	if (config.courses.length === 0) {
		return finishSkipped("尚未勾选任何自动签到课程");
	}

	const nowLocalMs = Date.now();
	const cacheFetchedMs = state.todayScheduleFetchedAt ? Date.parse(state.todayScheduleFetchedAt) : Number.NaN;
	const hasFreshSchedule =
		state.todayDate === todayDate &&
		Number.isFinite(cacheFetchedMs) &&
		nowLocalMs - cacheFetchedMs < SCHEDULE_CACHE_TTL_MS;

	// 定时触发且缓存新鲜时，先在本地预判窗口：无待签课程则 0 次请求 UCAS
	if (trigger === "timer" && hasFreshSchedule) {
		const cachedDue = findDueCourses(
			state.todaySchedule,
			todayDate,
			config.courses,
			state.signedSchedIds,
			config.leadMinutes,
			nowLocalMs,
		);
		if (cachedDue.length === 0) {
			return finishSkipped("当前无处于签到窗口的已选课程（已跳过上游请求）");
		}
	}

	// 需要同步课表或发起签到：单次登录复用 sessionId
	let session;
	try {
		session = await loginUcas(username, password);
	} catch (error) {
		if (error instanceof UcasApiError && error.status === 401) {
			const message = error.message || "登录失败，账号或密码可能已变更";
			const log = createLogEntry({
				date: todayDate,
				courseName: "账号登录",
				courseSchedId: "-",
				status: "AUTH_FAILED",
				message,
				trigger,
			});

			await updateAutoSignState((current) => ({
				...current,
				authFailed: true,
				authFailedAt: ranAt,
				authFailedMessage: message,
				lastRunAt: ranAt,
				lastRunSummary: `登录失败并已熔断：${message}`,
				logs: [log, ...current.logs],
			}));

			if (config.notifyOnFailure) {
				await sendFeishuNotice({
					level: "error",
					title: "UCAS 自动签到登录失败（已自动熔断）",
					lines: [
						`**原因**：${message}`,
						`**时间**：${todayDate} ${formatBeijingClockHM(new Date())}`,
						"已自动停止后续定时尝试。请在网页自动签到管理面板更新 UCAS 密码，并点击「重置熔断」。",
					],
				});
			}

			return {
				ok: false,
				skipped: false,
				reason: message,
				attempted: 0,
				succeeded: 0,
				pending: 0,
				failed: 1,
				authFailed: true,
				ranAt,
			};
		}

		const message = error instanceof Error ? error.message : "登录接口暂时不可用";
		return finishSkipped(`登录阶段异常（稍后重试）：${message}`);
	}

	// 拉取今日最新课表（自动合并多教师重复记录）
	let todaySchedule: CourseItem[];
	try {
		const rawCourses = await fetchDaySchedule(session, toYyyyMMdd(todayDate), { allowEmptyDay: true });
		todaySchedule = rawCourses.map((course) => ({ ...course, scheduleDate: todayDate }));
	} catch (error) {
		const message = error instanceof Error ? error.message : "课表查询异常";
		return finishSkipped(`拉取今日课表失败（稍后重试）：${message}`);
	}

	// 校准 UCAS 服务器时间
	let serverNowMs = Date.now();
	try {
		serverNowMs = await fetchServerTimestamp();
	} catch {
		serverNowMs = Date.now();
	}

	const dueCourses = findDueCourses(
		todaySchedule,
		todayDate,
		config.courses,
		state.signedSchedIds,
		config.leadMinutes,
		serverNowMs,
	);

	if (dueCourses.length === 0) {
		const summary =
			todaySchedule.length === 0
				? "已同步今日课表：今天无课程"
				: `已同步今日课表（共 ${todaySchedule.length} 门），当前无处于签到窗口的已选课程`;
		await updateAutoSignState((current) => ({
			...current,
			todayDate,
			todayScheduleFetchedAt: ranAt,
			todaySchedule,
			lastRunAt: ranAt,
			lastRunSummary: summary,
		}));
		return {
			ok: true,
			skipped: true,
			reason: summary,
			attempted: 0,
			succeeded: 0,
			pending: 0,
			failed: 0,
			authFailed: false,
			ranAt,
		};
	}

	const newLogs: AutoSignLogEntry[] = [];
	const newlySignedIds = new Set<string>(state.signedSchedIds);
	const alertedFailedIds = new Set<string>(state.alertedFailedSchedIds);

	let succeeded = 0;
	let pending = 0;
	let failed = 0;

	for (let index = 0; index < dueCourses.length; index += 1) {
		if (index > 0) {
			const delayMs = 2000 + Math.floor(Math.random() * 2500);
			await sleep(delayMs);
			try {
				serverNowMs = await fetchServerTimestamp();
			} catch {
				serverNowMs = Date.now();
			}
		}

		const { course, classBeginMs } = dueCourses[index];
		const schedId = normalizeCourseSchedId(course.id);
		if (!schedId) {
			failed += 1;
			newLogs.push(
				createLogEntry({
					date: todayDate,
					courseName: course.courseName || "未命名课程",
					courseSchedId: course.id || "-",
					status: "FAILED",
					message: "课程 ID 格式无效，跳过签到",
					trigger,
				}),
			);
			continue;
		}

		try {
			let outcome = await submitCourseSign(session, schedId, serverNowMs - PRIMARY_TIMESTAMP_BUFFER_MS);

			// 时间戳被上游拒绝（ERRCODE=100）时重新校准并换 6s 缓冲重试一次
			if (!outcome.body.success && outcome.errCode === "100") {
				try {
					serverNowMs = await fetchServerTimestamp();
				} catch {
					serverNowMs = Date.now();
				}
				outcome = await submitCourseSign(session, schedId, serverNowMs - FALLBACK_TIMESTAMP_BUFFER_MS);
			}

			if (outcome.body.success) {
				succeeded += 1;
				newlySignedIds.add(schedId);
				course.signStatus = "1";
				const stuSignId = outcome.body.result.stuSignId || undefined;
				newLogs.push(
					createLogEntry({
						date: todayDate,
						courseName: course.courseName || "未命名课程",
						courseSchedId: schedId,
						status: "SUCCESS",
						message: outcome.body.message || "签到成功",
						stuSignId,
						trigger,
					}),
				);

				if (config.notifyOnSuccess) {
					const teachers = formatTeacherNames(course.teacherName, 3).short;
					const lines = [
						`**课程**：${course.courseName || "未命名课程"}`,
						`**时间**：${todayDate} · ${formatCoursePeriods(course)}`,
					];
					if (course.classroom) lines.push(`**教室**：${course.classroom}`);
					if (teachers) lines.push(`**教师**：${teachers}`);
					if (stuSignId) lines.push(`**签到记录**：\`${stuSignId}\``);
					await sendFeishuNotice({
						level: "success",
						title: `自动签到成功：${course.courseName || "课程"}`,
						lines,
					});
				}
				continue;
			}

			const isPending = outcome.errCode === "101" || outcome.status === 409;
			if (isPending) {
				pending += 1;
				const msg = outcome.body.message || "老师尚未开启签到，将在下个周期补签";
				newLogs.push(
					createLogEntry({
						date: todayDate,
						courseName: course.courseName || "未命名课程",
						courseSchedId: schedId,
						status: "PENDING",
						message: msg,
						trigger,
					}),
				);

				// 超过开课后 15 分钟仍未签成功时发一次飞书提醒，避免漏签
				const pastLateThreshold = serverNowMs >= classBeginMs + LATE_PENDING_ALERT_AFTER_BEGIN_MS;
				if (config.notifyOnFailure && pastLateThreshold && !alertedFailedIds.has(schedId)) {
					alertedFailedIds.add(schedId);
					await sendFeishuNotice({
						level: "warning",
						title: `签到尚未完成，请留意：${course.courseName || "课程"}`,
						lines: [
							`**时间**：${todayDate} · ${formatCoursePeriods(course)}`,
							`**当前状态**：${msg}`,
							"系统将继续在窗口内尝试补签，建议顺手在网页端确认一下。",
						],
					});
				}
				continue;
			}

			failed += 1;
			const failMsg = outcome.body.message || "签到失败";
			newLogs.push(
				createLogEntry({
					date: todayDate,
					courseName: course.courseName || "未命名课程",
					courseSchedId: schedId,
					status: "FAILED",
					message: failMsg,
					trigger,
				}),
			);

			if (config.notifyOnFailure && !alertedFailedIds.has(schedId)) {
				alertedFailedIds.add(schedId);
				await sendFeishuNotice({
					level: "error",
					title: `自动签到失败：${course.courseName || "课程"}`,
					lines: [
						`**时间**：${todayDate} · ${formatCoursePeriods(course)}`,
						`**原因**：${failMsg}`,
						"建议打开网页端手动确认签到状态。",
					],
				});
			}
		} catch (error) {
			failed += 1;
			const errMsg = error instanceof Error ? error.message : "签到请求网络异常";
			newLogs.push(
				createLogEntry({
					date: todayDate,
					courseName: course.courseName || "未命名课程",
					courseSchedId: schedId,
					status: "FAILED",
					message: errMsg,
					trigger,
				}),
			);
		}
	}

	const summary = `本次检测 ${dueCourses.length} 门：成功 ${succeeded}，待补签 ${pending}，失败 ${failed}`;

	await updateAutoSignState((current) => ({
		...current,
		todayDate,
		todayScheduleFetchedAt: ranAt,
		todaySchedule,
		signedSchedIds: Array.from(newlySignedIds),
		alertedFailedSchedIds: Array.from(alertedFailedIds),
		lastRunAt: ranAt,
		lastRunSummary: summary,
		logs: [...newLogs.reverse(), ...current.logs],
	}));

	return {
		ok: failed === 0,
		skipped: false,
		reason: summary,
		attempted: dueCourses.length,
		succeeded,
		pending,
		failed,
		authFailed: false,
		ranAt,
	};
}

export async function runAutoSign(trigger: AutoSignTrigger): Promise<AutoSignRunOutcome> {
	if (activeRunPromise) {
		return activeRunPromise;
	}

	const promise = executeAutoSign(trigger).finally(() => {
		if (activeRunPromise === promise) {
			activeRunPromise = null;
		}
	});

	activeRunPromise = promise;
	return promise;
}
