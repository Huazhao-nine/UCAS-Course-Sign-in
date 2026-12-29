import { NextRequest } from "next/server";
import { isAuthorizedAutoSignRequest } from "@/lib/auto-sign/auth";
import { readMaskedSecrets } from "@/lib/auto-sign/secrets";
import { readAutoSignConfig, readAutoSignState } from "@/lib/auto-sign/store";
import type { AutoSignStatusPayload } from "@/lib/auto-sign/types";
import { jsonWithHeaders } from "@/lib/http/route-helpers";
import { getTodayInputDate } from "@/lib/ucas/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
	if (!(await isAuthorizedAutoSignRequest(req))) {
		return jsonWithHeaders({ message: "未授权，请先输入管理口令" }, { status: 401 });
	}

	const [secrets, config, state] = await Promise.all([
		readMaskedSecrets(),
		readAutoSignConfig(),
		readAutoSignState(),
	]);

	const payload: AutoSignStatusPayload = {
		secrets,
		config,
		state,
		todayDate: getTodayInputDate(),
	};

	return jsonWithHeaders(payload, { status: 200 });
}
