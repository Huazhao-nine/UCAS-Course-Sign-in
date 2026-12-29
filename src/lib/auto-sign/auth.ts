import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getSessionSecret, verifyTimerToken } from "./secrets";

export const AUTO_SIGN_COOKIE_NAME = "ucas_auto_sign_session";
const COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;

function timingSafeEquals(left: string, right: string): boolean {
	const a = Buffer.from(left, "utf8");
	const b = Buffer.from(right, "utf8");
	if (a.length !== b.length) {
		return false;
	}
	return crypto.timingSafeEqual(a, b);
}

function deriveCookieToken(sessionSecret: string): string {
	return crypto.createHmac("sha256", sessionSecret).update("ucas-auto-sign-cookie-v2").digest("hex");
}

export async function isAuthorizedAutoSignRequest(req: NextRequest): Promise<boolean> {
	const authHeader = req.headers.get("authorization") ?? "";
	if (authHeader.toLowerCase().startsWith("bearer ")) {
		const bearerToken = authHeader.slice(7).trim();
		if (bearerToken && (await verifyTimerToken(bearerToken))) {
			return true;
		}
	}

	const cookieValue = req.cookies.get(AUTO_SIGN_COOKIE_NAME)?.value ?? "";
	if (cookieValue) {
		const sessionSecret = await getSessionSecret();
		if (sessionSecret) {
			const expected = deriveCookieToken(sessionSecret);
			if (timingSafeEquals(cookieValue, expected)) {
				return true;
			}
		}
	}

	return false;
}

export async function attachAutoSignSessionCookie(req: NextRequest, res: NextResponse): Promise<void> {
	const sessionSecret = await getSessionSecret();
	if (!sessionSecret) return;

	const isHttps =
		req.nextUrl.protocol === "https:" ||
		(req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";

	res.cookies.set(AUTO_SIGN_COOKIE_NAME, deriveCookieToken(sessionSecret), {
		httpOnly: true,
		sameSite: "lax",
		secure: isHttps,
		path: "/",
		maxAge: COOKIE_MAX_AGE_SEC,
	});
}

export function clearAutoSignSessionCookie(res: NextResponse): void {
	res.cookies.set(AUTO_SIGN_COOKIE_NAME, "", {
		httpOnly: true,
		sameSite: "lax",
		path: "/",
		maxAge: 0,
	});
}
