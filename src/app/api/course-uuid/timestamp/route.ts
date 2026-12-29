import { jsonWithHeaders } from "@/lib/http/route-helpers";
import { fetchServerTimestamp, UcasApiError } from "@/lib/ucas/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const timestamp = await fetchServerTimestamp();
		return jsonWithHeaders({ success: true, timestamp }, { status: 200 });
	} catch (error) {
		if (error instanceof UcasApiError && error.code === "UPSTREAM_TIMESTAMP_INVALID") {
			return jsonWithHeaders({ success: false, message: "Invalid server response" }, { status: 502 });
		}
		return jsonWithHeaders({ success: false, message: "Failed to fetch server timestamp" }, { status: 504 });
	}
}
