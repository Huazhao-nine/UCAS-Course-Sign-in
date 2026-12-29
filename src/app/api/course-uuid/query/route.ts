import { NextRequest } from "next/server";
import {
	createIpRateLimiter,
	guardJsonPostRequest,
	handleUcasRouteError,
	isCredentialInputInvalid,
	jsonWithHeaders,
	toPositiveInt,
} from "@/lib/http/route-helpers";
import { fetchDaySchedule, fetchWeekSchedule, loginUcas, type UcasErrorStage } from "@/lib/ucas/client";
import { normalizeDateToYyyyMMdd } from "@/lib/ucas/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimiter = createIpRateLimiter({
	windowMax: toPositiveInt(process.env.RATE_LIMIT_5M_MAX, 10),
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
		const dateInput = String(guard.body.date ?? "").trim();
		const includeWeek = guard.body.week === true;

		if (isCredentialInputInvalid(username, password)) {
			return jsonWithHeaders({ message: "学号或密码格式错误" }, { status: 400 });
		}

		const date = normalizeDateToYyyyMMdd(dateInput);
		if (!date) {
			return jsonWithHeaders({ message: "日期格式错误，请使用 yyyyMMdd 或 yyyy-MM-dd" }, { status: 400 });
		}

		stage = "login";
		const session = await loginUcas(username, password);

		stage = "schedule";
		if (includeWeek) {
			const weekSchedule = await fetchWeekSchedule(session, date);
			return jsonWithHeaders(weekSchedule, { status: 200 });
		}

		const courses = await fetchDaySchedule(session, date, { allowEmptyDay: true });
		return jsonWithHeaders(
			{
				date,
				total: courses.length,
				courses,
			},
			{ status: 200 },
		);
	} catch (error) {
		return handleUcasRouteError("[course-uuid/query]", { startedAt, requestId, stage }, error);
	}
}
