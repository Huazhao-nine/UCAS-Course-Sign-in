import { NextRequest } from "next/server";
import { isAuthorizedAutoSignRequest } from "@/lib/auto-sign/auth";
import { runAutoSign } from "@/lib/auto-sign/runner";
import { readMaskedSecrets } from "@/lib/auto-sign/secrets";
import { readAutoSignConfig, readAutoSignState } from "@/lib/auto-sign/store";
import type { AutoSignTrigger } from "@/lib/auto-sign/types";
import { isSameOriginRequest, jsonWithHeaders } from "@/lib/http/route-helpers";
import { getTodayInputDate } from "@/lib/ucas/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
	const hasBearer = (req.headers.get("authorization") ?? "").toLowerCase().startsWith("bearer ");

	if (!hasBearer && !isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}

	if (!(await isAuthorizedAutoSignRequest(req))) {
		return jsonWithHeaders({ message: "未授权的自动签到触发请求" }, { status: 401 });
	}

	let requestedTrigger: AutoSignTrigger = hasBearer ? "timer" : "manual";
	try {
		const contentType = req.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			const body = (await req.json()) as Record<string, unknown>;
			if (body?.trigger === "timer" || body?.trigger === "manual") {
				requestedTrigger = body.trigger;
			}
		}
	} catch {}

	const outcome = await runAutoSign(requestedTrigger);
	const [secrets, config, state] = await Promise.all([
		readMaskedSecrets(),
		readAutoSignConfig(),
		readAutoSignState(),
	]);

	return jsonWithHeaders(
		{
			outcome,
			status: {
				secrets,
				config,
				state,
				todayDate: getTodayInputDate(),
			},
		},
		{ status: 200 },
	);
}
