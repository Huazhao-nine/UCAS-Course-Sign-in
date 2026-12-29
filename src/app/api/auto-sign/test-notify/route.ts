import { NextRequest } from "next/server";
import { isAuthorizedAutoSignRequest } from "@/lib/auto-sign/auth";
import { sendFeishuNotice } from "@/lib/auto-sign/notify";
import { isSameOriginRequest, jsonWithHeaders } from "@/lib/http/route-helpers";
import { formatBeijingClockHM, getTodayInputDate } from "@/lib/ucas/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
	if (!isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}

	if (!(await isAuthorizedAutoSignRequest(req))) {
		return jsonWithHeaders({ message: "未授权，请先输入管理口令" }, { status: 401 });
	}

	const now = new Date();
	const result = await sendFeishuNotice({
		level: "info",
		title: "UCAS 自动签到 · 飞书通知测试成功",
		lines: [
			`**测试时间**：${getTodayInputDate(now)} ${formatBeijingClockHM(now)}`,
			"飞书自定义机器人 Webhook 已连通，后续自动签到成功或异常将推送到这里。",
		],
	});

	if (result.skipped) {
		return jsonWithHeaders({ ok: false, message: "请先在面板中填写并保存飞书 Webhook 地址" }, { status: 400 });
	}

	if (!result.sent) {
		return jsonWithHeaders({ ok: false, message: result.error ?? "飞书通知发送失败" }, { status: 502 });
	}

	return jsonWithHeaders({ ok: true, message: "测试消息已发送到飞书群" }, { status: 200 });
}
