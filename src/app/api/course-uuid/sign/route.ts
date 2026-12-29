import { NextRequest } from "next/server";
import {
	createIpRateLimiter,
	guardJsonPostRequest,
	handleUcasRouteError,
	isCredentialInputInvalid,
	jsonWithHeaders,
	toPositiveInt,
} from "@/lib/http/route-helpers";
import { loginUcas, normalizeCourseSchedId, submitCourseSign, type UcasErrorStage } from "@/lib/ucas/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createIpRateLimiter({
	windowMax: toPositiveInt(process.env.RATE_LIMIT_5M_MAX, 100),
	dailyMax: toPositiveInt(process.env.RATE_LIMIT_DAILY_MAX, 20),
});

export async function POST(req: NextRequest) {
	const startedAt = Date.now();
	const requestId = crypto.randomUUID();
	let stage: UcasErrorStage = "request";

	try {
		const guard = await guardJsonPostRequest(req, rateLimiter);
		if (!guard.ok) {
			return guard.response;
		}

		const username = String(guard.body.username ?? "").trim();
		const password = String(guard.body.password ?? "");
		const courseSchedIdRaw = String(guard.body.courseSchedId ?? guard.body.timeTableId ?? "");
		const courseSchedId = normalizeCourseSchedId(courseSchedIdRaw);
		const clientTimestamp =
			typeof guard.body.timestamp === "number" && Number.isFinite(guard.body.timestamp)
				? guard.body.timestamp
				: Date.now();

		if (isCredentialInputInvalid(username, password)) {
			return jsonWithHeaders({ message: "学号或密码格式错误" }, { status: 400 });
		}

		if (!courseSchedId) {
			return jsonWithHeaders({ message: "课程 ID 格式错误" }, { status: 400 });
		}

		stage = "login";
		const session = await loginUcas(username, password);

		stage = "sign";
		const outcome = await submitCourseSign(session, courseSchedId, clientTimestamp);
		return jsonWithHeaders(outcome.body, { status: outcome.status });
	} catch (error) {
		return handleUcasRouteError("[course-uuid/sign]", { startedAt, requestId, stage }, error);
	}
}
