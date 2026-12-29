import { NextRequest } from "next/server";
import { isAuthorizedAutoSignRequest } from "@/lib/auto-sign/auth";
import { ensurePlannedSignTimes } from "@/lib/auto-sign/runner";
import { readMaskedSecrets, updateStoredSecrets, type UpdateSecretsPatch } from "@/lib/auto-sign/secrets";
import { readAutoSignState, updateAutoSignConfig, updateAutoSignState } from "@/lib/auto-sign/store";
import type { AutoSignCourseRule } from "@/lib/auto-sign/types";
import { isSameOriginRequest, jsonWithHeaders } from "@/lib/http/route-helpers";
import { getTodayInputDate } from "@/lib/ucas/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ToggleCoursePayload = {
	key?: unknown;
	courseId?: unknown;
	courseName?: unknown;
	teacherName?: unknown;
	enabled?: unknown;
};

function isValidFeishuWebhookUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:";
	} catch {
		return false;
	}
}

export async function PUT(req: NextRequest) {
	if (!isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}

	if (!(await isAuthorizedAutoSignRequest(req))) {
		return jsonWithHeaders({ message: "未授权，请先输入管理口令" }, { status: 401 });
	}

	let rawBody: unknown;
	try {
		rawBody = await req.json();
	} catch {
		return jsonWithHeaders({ message: "请求体 JSON 格式错误" }, { status: 400 });
	}

	const body = typeof rawBody === "object" && rawBody !== null ? (rawBody as Record<string, unknown>) : {};

	// 处理凭据与飞书 Webhook 加密保存
	const secretPatch: UpdateSecretsPatch = {};
	let hasSecretChange = false;
	let updatedUcasPassword = false;

	if (body.clearUcasCredentials === true) {
		secretPatch.clearUcasCredentials = true;
		hasSecretChange = true;
	} else {
		if (typeof body.ucasUsername === "string" && body.ucasUsername.trim()) {
			secretPatch.ucasUsername = body.ucasUsername.trim();
			hasSecretChange = true;
		}
		if (typeof body.ucasPassword === "string" && body.ucasPassword.length > 0) {
			secretPatch.ucasPassword = body.ucasPassword;
			hasSecretChange = true;
			updatedUcasPassword = true;
		}
	}

	if (body.clearFeishu === true) {
		secretPatch.clearFeishu = true;
		hasSecretChange = true;
	} else {
		if (typeof body.feishuWebhookUrl === "string" && body.feishuWebhookUrl.trim()) {
			const url = body.feishuWebhookUrl.trim();
			if (!isValidFeishuWebhookUrl(url)) {
				return jsonWithHeaders({ message: "飞书 Webhook 地址必须是有效的 https:// 链接" }, { status: 400 });
			}
			secretPatch.feishuWebhookUrl = url;
			hasSecretChange = true;
		}
		if (body.clearFeishuSecret === true) {
			secretPatch.clearFeishuSecret = true;
			hasSecretChange = true;
		} else if (typeof body.feishuWebhookSecret === "string" && body.feishuWebhookSecret.trim()) {
			secretPatch.feishuWebhookSecret = body.feishuWebhookSecret.trim();
			hasSecretChange = true;
		}
	}

	const secrets = hasSecretChange ? await updateStoredSecrets(secretPatch) : await readMaskedSecrets();

	const config = await updateAutoSignConfig((current) => {
		const next = { ...current, courses: [...current.courses] };

		if (typeof body.enabled === "boolean") {
			next.enabled = body.enabled;
		}
		if (typeof body.leadMinutes === "number" && Number.isFinite(body.leadMinutes)) {
			next.leadMinutes = Math.min(30, Math.max(1, Math.round(body.leadMinutes)));
		}
		if (body.pausedDate === null) {
			next.pausedDate = null;
		} else if (typeof body.pausedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.pausedDate.trim())) {
			next.pausedDate = body.pausedDate.trim();
		}
		if (typeof body.notifyOnSuccess === "boolean") {
			next.notifyOnSuccess = body.notifyOnSuccess;
		}
		if (typeof body.notifyOnFailure === "boolean") {
			next.notifyOnFailure = body.notifyOnFailure;
		}

		if (typeof body.removeCourseKey === "string" && body.removeCourseKey.trim()) {
			const targetKey = body.removeCourseKey.trim();
			next.courses = next.courses.filter((item) => item.key !== targetKey);
		}

		if (body.toggleCourse && typeof body.toggleCourse === "object") {
			const toggle = body.toggleCourse as ToggleCoursePayload;
			const key = typeof toggle.key === "string" ? toggle.key.trim() : "";
			const courseName = typeof toggle.courseName === "string" ? toggle.courseName.trim() : "";
			const teacherName = typeof toggle.teacherName === "string" ? toggle.teacherName.trim() : "";
			const courseId =
				typeof toggle.courseId === "string" && toggle.courseId.trim() ? toggle.courseId.trim() : undefined;
			const wantEnabled = toggle.enabled === true;

			if (key) {
				if (wantEnabled) {
					if (courseName) {
						const existingIndex = next.courses.findIndex(
							(item) => item.key === key || (courseId && item.courseId === courseId),
						);
						const rule: AutoSignCourseRule = {
							key,
							courseId,
							courseName,
							teacherName,
							addedAt: new Date().toISOString(),
						};
						if (existingIndex >= 0) {
							next.courses[existingIndex] = { ...next.courses[existingIndex], ...rule };
						} else {
							next.courses.push(rule);
						}
					}
				} else {
					next.courses = next.courses.filter(
						(item) => item.key !== key && !(courseId && item.courseId === courseId),
					);
				}
			}
		}

		return next;
	});

	const leadMinutesChanged = typeof body.leadMinutes === "number" && Number.isFinite(body.leadMinutes);
	let state = await readAutoSignState();
	if (body.resetAuthFailed === true || updatedUcasPassword || leadMinutesChanged || body.toggleCourse) {
		const todayDate = getTodayInputDate();
		state = await updateAutoSignState((current) => {
			const basePlans = leadMinutesChanged ? {} : current.plannedSignAtBySchedId;
			const { plans } = ensurePlannedSignTimes(
				current.todaySchedule,
				todayDate,
				config.courses,
				basePlans,
				current.signedSchedIds,
				config.leadMinutes,
				Date.now(),
			);
			return {
				...current,
				plannedSignAtBySchedId: plans,
				...(body.resetAuthFailed === true || updatedUcasPassword
					? { authFailed: false, authFailedAt: null, authFailedMessage: null }
					: {}),
			};
		});
	}

	return jsonWithHeaders(
		{
			secrets,
			config,
			state,
			todayDate: getTodayInputDate(),
		},
		{ status: 200 },
	);
}
