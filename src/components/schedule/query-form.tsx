import type { FormEvent } from "react";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { getTodayInputDate } from "@/lib/ucas/schedule";
import type { ScheduleView } from "@/lib/ucas/types";
import type { ToastState } from "./toast-notification";

type QueryFormProps = {
	scheduleView: ScheduleView;
	username: string;
	password: string;
	showPassword: boolean;
	rememberCredentials: boolean;
	date: string;
	loading: boolean;
	collapsed: boolean;
	canCollapse: boolean;
	queryFeedback: ToastState | null;
	onUsernameChange: (value: string) => void;
	onPasswordChange: (value: string) => void;
	onToggleShowPassword: () => void;
	onRememberCredentialsChange: (checked: boolean) => void;
	onClearSavedCredentials: () => void;
	onDateChange: (value: string) => void;
	onToggleCollapsed: () => void;
	onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

export function QueryForm({
	scheduleView,
	username,
	password,
	showPassword,
	rememberCredentials,
	date,
	loading,
	collapsed,
	canCollapse,
	queryFeedback,
	onUsernameChange,
	onPasswordChange,
	onToggleShowPassword,
	onRememberCredentialsChange,
	onClearSavedCredentials,
	onDateChange,
	onToggleCollapsed,
	onSubmit,
}: QueryFormProps) {
	if (collapsed) {
		if (queryFeedback && queryFeedback.kind === "error") {
			return (
				<div className="course-inline-alert" role="alert">
					<span>{queryFeedback.message}</span>
					<button type="button" className="course-quiet-button" onClick={onToggleCollapsed}>
						检查账号
					</button>
				</div>
			);
		}
		return null;
	}

	return (
		<form className="course-query" onSubmit={onSubmit} aria-labelledby="query-title">
			<div className="course-query__heading">
				<h2 id="query-title">账号与日期</h2>
				{canCollapse ? (
					<button
						type="button"
						className="course-quiet-button"
						onClick={onToggleCollapsed}
						aria-expanded="true"
					>
						收起
					</button>
				) : null}
			</div>

			<div className="course-query__fields">
				<div className="course-field">
					<label htmlFor="student-id">学号</label>
					<input
						id="student-id"
						className="course-input"
						name="studentId"
						value={username}
						onChange={(event) => onUsernameChange(event.target.value)}
						autoComplete="username"
						autoCapitalize="none"
						spellCheck={false}
						required
					/>
				</div>

				<div className="course-field">
					<label htmlFor="student-password">密码</label>
					<div className="course-password-control">
						<input
							id="student-password"
							className="course-input"
							type={showPassword ? "text" : "password"}
							name="password"
							value={password}
							onChange={(event) => onPasswordChange(event.target.value)}
							autoComplete="current-password"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							required
						/>
						<button
							type="button"
							className="course-password-toggle"
							aria-controls="student-password"
							aria-label={showPassword ? "隐藏密码" : "显示密码"}
							onClick={onToggleShowPassword}
						>
							{showPassword ? "隐藏" : "显示"}
						</button>
					</div>
				</div>

				<div className="course-field date-field">
					<label htmlFor="course-date">日期</label>
					<div className="course-date-control">
						<input
							type="date"
							id="course-date"
							className="course-input course-date-input"
							name="courseDate"
							value={date}
							onChange={(event) => onDateChange(event.target.value)}
							required
						/>
						<button
							type="button"
							className="course-quiet-button course-today-button"
							onClick={() => onDateChange(getTodayInputDate())}
							aria-label="将查询日期设为今天"
						>
							今天
						</button>
					</div>
				</div>

				<GlassButton
					material="tinted"
					size="lg"
					pull={false}
					disabled={loading}
					className="course-query-submit"
					type="submit"
					aria-busy={loading}
				>
					{loading ? "查询中…" : scheduleView === "week" ? "查询课表" : "查询当天"}
				</GlassButton>
			</div>

			{queryFeedback && queryFeedback.kind !== "loading" ? (
				<p
					className="course-query__feedback"
					role={queryFeedback.kind === "error" ? "alert" : "status"}
				>
					{queryFeedback.message}
				</p>
			) : null}

			<div className="course-storage">
				<div className="course-storage__row">
					<label className="course-storage__toggle">
						<input
							type="checkbox"
							checked={rememberCredentials}
							aria-describedby={rememberCredentials ? "course-storage-help" : undefined}
							onChange={(event) => onRememberCredentialsChange(event.target.checked)}
						/>
						<span>记住账号和密码</span>
					</label>
					{rememberCredentials ? (
						<button
							type="button"
							className="course-quiet-button course-storage__clear"
							aria-label="清除本机保存的账号和密码"
							onClick={onClearSavedCredentials}
						>
							清除保存
						</button>
					) : null}
				</div>
				{rememberCredentials ? (
					<p className="course-storage__help" id="course-storage-help">
						仅保存在此浏览器，下次打开将自动载入本周缓存课表。
					</p>
				) : null}
			</div>
		</form>
	);
}
