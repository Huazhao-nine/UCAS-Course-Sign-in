import type { CourseItem } from "@/lib/ucas/types";
import type { MaskedAutoSignSecrets } from "./secrets";

export type AutoSignCourseRule = {
	key: string;
	courseId?: string;
	courseName: string;
	teacherName: string;
	addedAt: string;
};

export type AutoSignConfig = {
	enabled: boolean;
	leadMinutes: number;
	pausedDate: string | null;
	courses: AutoSignCourseRule[];
	notifyOnSuccess: boolean;
	notifyOnFailure: boolean;
	updatedAt: string;
};

export type AutoSignLogStatus = "SUCCESS" | "PENDING" | "FAILED" | "AUTH_FAILED";
export type AutoSignTrigger = "timer" | "manual";

export type AutoSignLogEntry = {
	id: string;
	at: string;
	date: string;
	courseName: string;
	courseSchedId: string;
	status: AutoSignLogStatus;
	message: string;
	stuSignId?: string;
	trigger: AutoSignTrigger;
};

export type AutoSignState = {
	todayDate: string;
	todayScheduleFetchedAt: string | null;
	todaySchedule: CourseItem[];
	plannedSignAtBySchedId: Record<string, string>;
	nextRetryAtBySchedId: Record<string, string>;
	attemptCountBySchedId: Record<string, number>;
	signedSchedIds: string[];
	alertedFailedSchedIds: string[];
	authFailed: boolean;
	authFailedAt: string | null;
	authFailedMessage: string | null;
	lastRunAt: string | null;
	lastRunSummary: string | null;
	logs: AutoSignLogEntry[];
};

export type AutoSignRunOutcome = {
	ok: boolean;
	skipped: boolean;
	reason: string;
	attempted: number;
	succeeded: number;
	pending: number;
	failed: number;
	authFailed: boolean;
	ranAt: string;
};

export type AutoSignStatusPayload = {
	secrets: MaskedAutoSignSecrets;
	config: AutoSignConfig;
	state: AutoSignState;
	todayDate: string;
};
