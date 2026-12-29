"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { AutoSignRunOutcome, AutoSignStatusPayload } from "@/lib/auto-sign/types";
import {
	formatBeijingClockHM,
	formatCoursePeriods,
	formatTeacherNames,
	getCourseRuleKey,
} from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type AutoSignDialogProps = {
	initialized: boolean | null;
	authenticated: boolean;
	status: AutoSignStatusPayload | null;
	busy: boolean;
	availableCourses: CourseItem[];
	currentUsername: string;
	currentPassword: string;
	onUnlockOrSetup: (secret: string) => Promise<{ ok: boolean; message?: string }>;
	onLock: () => Promise<void>;
	onChangePasscode: (newSecret: string) => Promise<{ ok: boolean; message: string }>;
	onUpdateConfig: (patch: Record<string, unknown>) => Promise<{ ok: boolean; message?: string }>;
	onToggleCourse: (
		course: Pick<CourseItem, "courseId" | "courseName" | "teacherName">,
		enabled: boolean,
	) => Promise<{ ok: boolean; message?: string }>;
	onRunNow: () => Promise<{ ok: boolean; outcome?: AutoSignRunOutcome; message?: string }>;
	onTestFeishu: () => Promise<{ ok: boolean; message: string }>;
	onRefresh: () => Promise<unknown>;
	onClose: () => void;
};

function formatShortTime(iso: string | null): string {
	if (!iso) return "尚未运行";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("zh-CN", {
		timeZone: "Asia/Shanghai",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(date);
}

const LOG_STATUS_LABELS = {
	SUCCESS: { text: "成功", className: "autosign-log-tag--success" },
	PENDING: { text: "待补签", className: "autosign-log-tag--pending" },
	FAILED: { text: "失败", className: "autosign-log-tag--error" },
	AUTH_FAILED: { text: "登录熔断", className: "autosign-log-tag--error" },
} as const;

export function AutoSignDialog({
	initialized,
	authenticated,
	status,
	busy,
	availableCourses,
	currentUsername,
	currentPassword,
	onUnlockOrSetup,
	onLock,
	onChangePasscode,
	onUpdateConfig,
	onToggleCourse,
	onRunNow,
	onTestFeishu,
	onRefresh,
	onClose,
}: AutoSignDialogProps) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const titleId = useId();
	const [secretInput, setSecretInput] = useState("");
	const [confirmSecretInput, setConfirmSecretInput] = useState("");
	const [ucasUserDraft, setUcasUserDraft] = useState("");
	const [ucasPassDraft, setUcasPassDraft] = useState("");
	const [editingCredentials, setEditingCredentials] = useState(false);
	const [feishuUrlDraft, setFeishuUrlDraft] = useState("");
	const [feishuSecretDraft, setFeishuSecretDraft] = useState("");
	const [editingFeishu, setEditingFeishu] = useState(false);
	const [editingPasscode, setEditingPasscode] = useState(false);
	const [newPasscodeDraft, setNewPasscodeDraft] = useState("");
	const [confirmNewPasscodeDraft, setConfirmNewPasscodeDraft] = useState("");
	const [feedback, setFeedback] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (dialog && !dialog.open) {
			dialog.showModal();
		}
		if (authenticated) {
			void onRefresh();
		}
	}, [authenticated, onRefresh]);

	const candidateCourses = useMemo(() => {
		const seen = new Set<string>();
		const list: Array<{
			key: string;
			courseId?: string;
			courseName: string;
			teacherName: string;
		}> = [];

		for (const course of availableCourses) {
			if (!course.courseName) continue;
			const key = getCourseRuleKey(course);
			if (seen.has(key)) continue;
			seen.add(key);
			list.push({
				key,
				courseId: course.courseId,
				courseName: course.courseName,
				teacherName: course.teacherName,
			});
		}

		return list;
	}, [availableCourses]);

	const enabledKeys = useMemo(() => {
		const keys = new Set<string>();
		const ids = new Set<string>();
		for (const rule of status?.config.courses ?? []) {
			keys.add(rule.key);
			if (rule.courseId) ids.add(rule.courseId);
		}
		return { keys, ids };
	}, [status]);

	const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
		if (event.target === dialogRef.current) {
			dialogRef.current.close();
		}
	};

	const handleAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setFeedback(null);

		if (initialized === false) {
			if (secretInput.trim().length < 4) {
				setFeedback({ kind: "error", text: "管理口令至少需要 4 个字符" });
				return;
			}
			if (secretInput !== confirmSecretInput) {
				setFeedback({ kind: "error", text: "两次输入的管理口令不一致" });
				return;
			}
		}

		const result = await onUnlockOrSetup(secretInput);
		if (!result.ok) {
			setFeedback({ kind: "error", text: result.message ?? "口令验证失败" });
			return;
		}
		setSecretInput("");
		setConfirmSecretInput("");
		setFeedback({
			kind: "success",
			text: initialized === false ? "管理口令已设置，现在可以配置账号与课程" : "已解锁自动签到管理",
		});
	};

	const handleSaveCredentials = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setFeedback(null);
		const safeUser = ucasUserDraft.trim() || status?.secrets.ucasUsername || "";
		if (!safeUser) {
			setFeedback({ kind: "error", text: "请输入 UCAS 学号" });
			return;
		}
		if (!status?.secrets.credentialsConfigured && !ucasPassDraft) {
			setFeedback({ kind: "error", text: "请输入 UCAS 密码" });
			return;
		}
		const res = await onUpdateConfig({
			ucasUsername: safeUser,
			...(ucasPassDraft ? { ucasPassword: ucasPassDraft } : {}),
		});
		if (!res.ok) {
			setFeedback({ kind: "error", text: res.message ?? "保存账号失败" });
			return;
		}
		setUcasPassDraft("");
		setEditingCredentials(false);
		setFeedback({ kind: "success", text: "UCAS 自动签到账号已加密保存到服务器" });
	};

	const handleFillCurrentAccount = () => {
		if (!currentUsername.trim()) return;
		setUcasUserDraft(currentUsername.trim());
		if (currentPassword) {
			setUcasPassDraft(currentPassword);
		}
		setEditingCredentials(true);
	};

	const handleSaveFeishu = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setFeedback(null);
		if (!feishuUrlDraft.trim() && !status?.secrets.feishuConfigured) {
			setFeedback({ kind: "error", text: "请输入飞书自定义机器人 Webhook 地址" });
			return;
		}
		const res = await onUpdateConfig({
			...(feishuUrlDraft.trim() ? { feishuWebhookUrl: feishuUrlDraft.trim() } : {}),
			...(feishuSecretDraft.trim() ? { feishuWebhookSecret: feishuSecretDraft.trim() } : {}),
		});
		if (!res.ok) {
			setFeedback({ kind: "error", text: res.message ?? "保存飞书配置失败" });
			return;
		}
		setFeishuUrlDraft("");
		setFeishuSecretDraft("");
		setEditingFeishu(false);
		setFeedback({ kind: "success", text: "飞书机器人配置已加密保存" });
	};

	const handleRunNow = async () => {
		setFeedback(null);
		const res = await onRunNow();
		if (!res.ok) {
			setFeedback({ kind: "error", text: res.message ?? "执行失败" });
			return;
		}
		setFeedback({ kind: "info", text: res.message ?? "检测已完成" });
	};

	const handleTestFeishu = async () => {
		setFeedback(null);
		const res = await onTestFeishu();
		setFeedback({ kind: res.ok ? "success" : "error", text: res.message });
	};

	const handleChangePasscode = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setFeedback(null);
		if (newPasscodeDraft.trim().length < 4) {
			setFeedback({ kind: "error", text: "新管理口令至少需要 4 个字符" });
			return;
		}
		if (newPasscodeDraft !== confirmNewPasscodeDraft) {
			setFeedback({ kind: "error", text: "两次输入的新口令不一致" });
			return;
		}
		const res = await onChangePasscode(newPasscodeDraft);
		setFeedback({ kind: res.ok ? "success" : "error", text: res.message });
		if (res.ok) {
			setNewPasscodeDraft("");
			setConfirmNewPasscodeDraft("");
			setEditingPasscode(false);
		}
	};

	const config = status?.config;
	const state = status?.state;
	const secrets = status?.secrets;
	const todayDate = status?.todayDate ?? "";
	const isPausedToday = Boolean(config?.pausedDate && config.pausedDate === todayDate);
	const showCredentialsForm = Boolean(secrets && (!secrets.credentialsConfigured || editingCredentials));
	const showFeishuForm = Boolean(secrets && (!secrets.feishuConfigured || editingFeishu));

	return (
		<dialog
			ref={dialogRef}
			className="course-detail-dialog autosign-dialog"
			aria-labelledby={titleId}
			onClose={onClose}
			onClick={handleBackdropClick}
		>
			<div className="course-detail-dialog__inner">
				<header className="course-detail-dialog__header">
					<div className="course-detail-dialog__title-block">
						<h3 id={titleId}>自动签到管理</h3>
						<p className="autosign-subtitle">仅签到手动勾选的课程 · 本地加密存储 · 飞书通知</p>
					</div>
					<button
						type="button"
						className="course-detail-dialog__close"
						aria-label="关闭自动签到管理"
						onClick={() => dialogRef.current?.close()}
					>
						×
					</button>
				</header>

				{initialized === null ? (
					<p className="autosign-hint">正在检查自动签到状态…</p>
				) : !authenticated ? (
					<form className="autosign-unlock-form" onSubmit={handleAuthSubmit}>
						{initialized === false ? (
							<>
								<div className="autosign-empty-box">
									<p className="autosign-empty-box__title">首次使用：设置你的管理口令</p>
									<p className="autosign-empty-box__desc">
										无需配置环境变量。设置管理口令后即可在网页里保存 UCAS 账号、飞书 Webhook 并勾选课程，所有敏感信息均加密保存在服务器本地 <code>.data/</code> 目录。
									</p>
								</div>
								<label htmlFor={`${titleId}-secret`}>管理口令（至少 4 位）</label>
								<input
									id={`${titleId}-secret`}
									type="password"
									className="course-input"
									value={secretInput}
									onChange={(event) => setSecretInput(event.target.value)}
									placeholder="输入自定义管理口令"
									autoComplete="new-password"
									required
								/>
								<label htmlFor={`${titleId}-confirm`}>确认管理口令</label>
								<input
									id={`${titleId}-confirm`}
									type="password"
									className="course-input"
									value={confirmSecretInput}
									onChange={(event) => setConfirmSecretInput(event.target.value)}
									placeholder="再次输入以确认"
									autoComplete="new-password"
									required
								/>
								<button
									type="submit"
									disabled={busy || !secretInput.trim() || !confirmSecretInput.trim()}
									className="action-btn action-btn--primary min-h-10 rounded-lg px-4 text-sm font-semibold"
								>
									{busy ? "初始化中…" : "设置口令并进入"}
								</button>
							</>
						) : (
							<>
								<label htmlFor={`${titleId}-secret`}>输入管理口令</label>
								<div className="autosign-unlock-row">
									<input
										id={`${titleId}-secret`}
										type="password"
										className="course-input"
										value={secretInput}
										onChange={(event) => setSecretInput(event.target.value)}
										placeholder="仅本人管理使用"
										autoComplete="current-password"
										required
									/>
									<button
										type="submit"
										disabled={busy || !secretInput.trim()}
										className="action-btn action-btn--primary min-h-10 rounded-lg px-4 text-sm font-semibold"
									>
										{busy ? "验证中…" : "解锁"}
									</button>
								</div>
							</>
						)}

						{feedback ? (
							<p className={`autosign-feedback autosign-feedback--${feedback.kind}`} role="alert">
								{feedback.text}
							</p>
						) : null}
					</form>
				) : config && state && secrets ? (
					<div className="autosign-sections">
						{/* 顶部状态栏 */}
						<div className="autosign-env-strip">
							<span className={`autosign-env-pill ${secrets.credentialsConfigured ? "autosign-env-pill--ok" : "autosign-env-pill--warn"}`}>
								UCAS 账号 {secrets.credentialsConfigured ? "已加密保存" : "待填写"}
							</span>
							<span className={`autosign-env-pill ${secrets.feishuConfigured ? "autosign-env-pill--ok" : ""}`}>
								飞书推送 {secrets.feishuConfigured ? (secrets.feishuSigned ? "已配置(签名)" : "已配置") : "未配置"}
							</span>
							<div className="autosign-env-actions">
								<button
									type="button"
									className="course-text-button"
									disabled={busy}
									onClick={() => setEditingPasscode((prev) => !prev)}
								>
									{editingPasscode ? "取消改口令" : "改口令"}
								</button>
								<button
									type="button"
									className="course-text-button"
									disabled={busy}
									onClick={() => void onLock()}
								>
									锁定退出
								</button>
							</div>
						</div>

						{editingPasscode ? (
							<form className="autosign-card autosign-subform" onSubmit={handleChangePasscode}>
								<div className="autosign-subform__grid">
									<input
										type="password"
										className="course-input"
										value={newPasscodeDraft}
										onChange={(event) => setNewPasscodeDraft(event.target.value)}
										placeholder="输入新管理口令（至少 4 位）"
										autoComplete="new-password"
										required
									/>
									<input
										type="password"
										className="course-input"
										value={confirmNewPasscodeDraft}
										onChange={(event) => setConfirmNewPasscodeDraft(event.target.value)}
										placeholder="确认新管理口令"
										autoComplete="new-password"
										required
									/>
								</div>
								<div className="autosign-subform__footer">
									<span className="autosign-hint">修改后当前浏览器保持已解锁，其他设备需重新输入新口令</span>
									<button
										type="submit"
										disabled={busy}
										className="action-btn action-btn--secondary min-h-8 rounded-lg px-3.5 text-xs font-semibold"
									>
										更新口令
									</button>
								</div>
							</form>
						) : null}

						{feedback ? (
							<p className={`autosign-feedback autosign-feedback--${feedback.kind}`} role="status">
								{feedback.text}
							</p>
						) : null}

						{/* 401 熔断告警 */}
						{state.authFailed ? (
							<div className="autosign-alert">
								<div>
									<strong>已触发登录熔断</strong>
									<p>{state.authFailedMessage || "UCAS 登录返回 401，已暂停后续自动尝试。"}</p>
								</div>
								<button
									type="button"
									className="course-quiet-button"
									disabled={busy}
									onClick={() => void onUpdateConfig({ resetAuthFailed: true })}
								>
									重置熔断
								</button>
							</div>
						) : null}

						{/* 1. UCAS 账号配置 */}
						<div className="autosign-card">
							<div className="autosign-card__header">
								<div>
									<strong>UCAS 自动签到账号</strong>
									<p className="autosign-last-run">
										{secrets.credentialsConfigured
											? `已保存：${secrets.ucasUsername}（密码已 AES-256 加密存储）`
											: "请填写用于服务器后台自动签到的学号和密码"}
									</p>
								</div>
								<div className="autosign-inline-actions">
									{currentUsername.trim() && showCredentialsForm ? (
										<button
											type="button"
											className="course-text-button"
											disabled={busy}
											onClick={handleFillCurrentAccount}
										>
											填入当前账号
										</button>
									) : null}
									{secrets.credentialsConfigured ? (
										<button
											type="button"
											className="course-quiet-button"
											disabled={busy}
											onClick={() => {
												setUcasUserDraft(secrets.ucasUsername);
												setUcasPassDraft("");
												setEditingCredentials((prev) => !prev);
											}}
										>
											{editingCredentials ? "取消" : "修改"}
										</button>
									) : null}
								</div>
							</div>

							{showCredentialsForm ? (
								<form className="autosign-subform" onSubmit={handleSaveCredentials}>
									<div className="autosign-subform__grid">
										<input
											type="text"
											className="course-input"
											value={ucasUserDraft}
											onChange={(event) => setUcasUserDraft(event.target.value)}
											placeholder={secrets.ucasUsername || "UCAS 学号 / 邮箱"}
											autoComplete="username"
										/>
										<input
											type="password"
											className="course-input"
											value={ucasPassDraft}
											onChange={(event) => setUcasPassDraft(event.target.value)}
											placeholder={secrets.credentialsConfigured ? "输入新密码（留空不改）" : "UCAS 密码"}
											autoComplete="current-password"
										/>
									</div>
									<div className="autosign-subform__footer">
										{secrets.credentialsConfigured ? (
											<button
												type="button"
												className="course-text-button"
												disabled={busy}
												onClick={() => void onUpdateConfig({ clearUcasCredentials: true })}
											>
												清除账号
											</button>
										) : (
											<span className="autosign-hint">仅加密保存在服务器本地 `.data/`</span>
										)}
										<button
											type="submit"
											disabled={busy}
											className="action-btn action-btn--secondary min-h-8 rounded-lg px-3.5 text-xs font-semibold"
										>
											保存账号
										</button>
									</div>
								</form>
							) : null}
						</div>

						{/* 2. 飞书机器人通知配置 */}
						<div className="autosign-card">
							<div className="autosign-card__header">
								<div>
									<strong>飞书机器人通知</strong>
									<p className="autosign-last-run">
										{secrets.feishuConfigured
											? `${secrets.feishuWebhookPreview}${secrets.feishuSigned ? " · 已启用签名校验" : ""}`
											: "可选：填写飞书群自定义机器人 Webhook 地址"}
									</p>
								</div>
								<div className="autosign-inline-actions">
									{secrets.feishuConfigured ? (
										<>
											<button
												type="button"
												className="course-quiet-button"
												disabled={busy}
												onClick={() => void handleTestFeishu()}
											>
												测试飞书
											</button>
											<button
												type="button"
												className="course-text-button"
												disabled={busy}
												onClick={() => setEditingFeishu((prev) => !prev)}
											>
												{editingFeishu ? "取消" : "修改"}
											</button>
										</>
									) : null}
								</div>
							</div>

							{showFeishuForm ? (
								<form className="autosign-subform" onSubmit={handleSaveFeishu}>
									<input
										type="url"
										className="course-input"
										value={feishuUrlDraft}
										onChange={(event) => setFeishuUrlDraft(event.target.value)}
										placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
									/>
									<input
										type="password"
										className="course-input"
										value={feishuSecretDraft}
										onChange={(event) => setFeishuSecretDraft(event.target.value)}
										placeholder="签名校验密钥（可选，未开启签名校验可留空）"
									/>
									<div className="autosign-subform__footer">
										{secrets.feishuConfigured ? (
											<button
												type="button"
												className="course-text-button"
												disabled={busy}
												onClick={() => {
													void onUpdateConfig({ clearFeishu: true });
													setEditingFeishu(false);
												}}
											>
												清除飞书配置
											</button>
										) : (
											<span className="autosign-hint">群设置 → 群机器人 → 添加自定义机器人获取</span>
										)}
										<button
											type="submit"
											disabled={busy}
											className="action-btn action-btn--secondary min-h-8 rounded-lg px-3.5 text-xs font-semibold"
										>
											保存飞书
										</button>
									</div>
								</form>
							) : null}

							<div className="autosign-notify-toggles">
								<label>
									<input
										type="checkbox"
										checked={config.notifyOnSuccess}
										disabled={busy}
										onChange={(event) =>
											void onUpdateConfig({ notifyOnSuccess: event.target.checked })
										}
									/>
									<span>签到成功通知</span>
								</label>
								<label>
									<input
										type="checkbox"
										checked={config.notifyOnFailure}
										disabled={busy}
										onChange={(event) =>
											void onUpdateConfig({ notifyOnFailure: event.target.checked })
										}
									/>
									<span>异常 / 熔断告警</span>
								</label>
							</div>
						</div>

						{/* 3. 核心开关与策略 */}
						<div className="autosign-card">
							<div className="autosign-control-row">
								<div>
									<strong>自动签到总开关</strong>
									<p>开启后由服务器定时器在签到窗口内自动执行</p>
								</div>
								<button
									type="button"
									role="switch"
									aria-checked={config.enabled}
									disabled={busy}
									className={`autosign-switch ${config.enabled ? "autosign-switch--on" : ""}`}
									onClick={() => void onUpdateConfig({ enabled: !config.enabled })}
								>
									<span className="autosign-switch__thumb" />
								</button>
							</div>

							<div className="autosign-control-row">
								<div>
									<strong>随机签到窗口</strong>
									<p>在开课前 N 分钟至开课前 1 分钟内随机选点签到</p>
								</div>
								<select
									aria-label="提前签到分钟数"
									className="autosign-select numeric-tabular"
									value={config.leadMinutes}
									disabled={busy}
									onChange={(event) => void onUpdateConfig({ leadMinutes: Number(event.target.value) })}
								>
									{[5, 10, 15, 20, 25, 30].map((min) => (
										<option key={min} value={min}>
											开课前 {min} 分钟内随机
										</option>
									))}
								</select>
							</div>

							<div className="autosign-control-row">
								<div>
									<strong>今日临时暂停</strong>
									<p>请假时可仅跳过今天（{todayDate}）</p>
								</div>
								<button
									type="button"
									className="course-quiet-button"
									disabled={busy}
									onClick={() =>
										void onUpdateConfig({ pausedDate: isPausedToday ? null : todayDate })
									}
								>
									{isPausedToday ? "恢复今日自动签" : "暂停今日"}
								</button>
							</div>
						</div>

						{/* 4. 已勾选白名单课程 */}
						<div className="autosign-card">
							<div className="autosign-card__header">
								<strong>已勾选课程白名单（{config.courses.length}）</strong>
								<span>跨周持续生效</span>
							</div>

							{config.courses.length === 0 ? (
								<p className="autosign-hint">
									当前未勾选任何课程。可在下方快捷勾选，或点课表里的任意课程卡片开启。
								</p>
							) : (
								<ul className="autosign-rule-list">
									{config.courses.map((rule) => (
										<li key={rule.key} className="autosign-rule-item">
											<div className="autosign-rule-item__info">
												<span>{rule.courseName}</span>
												{rule.teacherName ? (
													<small>{formatTeacherNames(rule.teacherName, 3).short}</small>
												) : null}
											</div>
											<button
												type="button"
												className="course-text-button"
												disabled={busy}
												onClick={() => void onUpdateConfig({ removeCourseKey: rule.key })}
											>
												移除
											</button>
										</li>
									))}
								</ul>
							)}

							{candidateCourses.length > 0 ? (
								<div className="autosign-picker">
									<p className="autosign-picker__label">从当前已加载课表中快捷勾选：</p>
									<div className="autosign-picker__list">
										{candidateCourses.map((item) => {
											const checked =
												enabledKeys.keys.has(item.key) ||
												Boolean(item.courseId && enabledKeys.ids.has(item.courseId));
											return (
												<label key={item.key} className="autosign-picker__item">
													<input
														type="checkbox"
														checked={checked}
														disabled={busy}
														onChange={(event) =>
															void onToggleCourse(item, event.target.checked)
														}
													/>
													<span>{item.courseName}</span>
												</label>
											);
										})}
									</div>
								</div>
							) : null}
						</div>

						{/* 5. 运行状态与日志 */}
						<div className="autosign-card">
							<div className="autosign-card__header">
								<div>
									<strong>执行状态与日志</strong>
									<p className="autosign-last-run numeric-tabular">
										上次检测：{formatShortTime(state.lastRunAt)}
										{state.lastRunSummary ? ` · ${state.lastRunSummary}` : ""}
									</p>
								</div>
								<button
									type="button"
									className="action-btn action-btn--secondary min-h-8 rounded-lg px-3 text-xs font-semibold"
									disabled={busy || !secrets.credentialsConfigured}
									onClick={() => void handleRunNow()}
								>
									{busy ? "检测中…" : state.todayScheduleFetchedAt ? "立即检测" : "同步并检测"}
								</button>
							</div>

							{(() => {
								const todayPlans = state.todaySchedule
									.filter((course) => {
										const key = getCourseRuleKey(course);
										return (
											enabledKeys.keys.has(key) ||
											Boolean(course.courseId && enabledKeys.ids.has(course.courseId))
										);
									})
									.map((course) => {
										const signed =
											course.signStatus === "1" ||
											(course.id ? state.signedSchedIds.includes(course.id) : false);
										const plannedIso = course.id ? state.plannedSignAtBySchedId[course.id] : undefined;
										const plannedText = plannedIso ? formatBeijingClockHM(new Date(plannedIso)) : "";
										return { course, signed, plannedText };
									});

								if (todayPlans.length === 0) return null;

								return (
									<div className="autosign-plan-box">
										<p className="autosign-picker__label">今日已匹配课程的随机签到计划：</p>
										<ul className="autosign-plan-list">
											{todayPlans.map(({ course, signed, plannedText }) => (
												<li key={`${course.id}-${course.uuid}`} className="autosign-plan-item">
													<div className="autosign-plan-item__info">
														<span>{course.courseName}</span>
														<small className="numeric-tabular">{formatCoursePeriods(course)}</small>
													</div>
													<span
														className={`autosign-log-tag numeric-tabular ${signed ? "autosign-log-tag--success" : "autosign-log-tag--pending"}`}
													>
														{signed ? "已签到" : plannedText ? `计划 ${plannedText}` : "待排期"}
													</span>
												</li>
											))}
										</ul>
									</div>
								);
							})()}

							{state.logs.length === 0 ? (
								<p className="autosign-hint">暂无签到执行记录。</p>
							) : (
								<ul className="autosign-log-list">
									{state.logs.slice(0, 15).map((entry) => {
										const tag = LOG_STATUS_LABELS[entry.status];
										return (
											<li key={entry.id} className="autosign-log-item">
												<div className="autosign-log-item__top">
													<span className={`autosign-log-tag ${tag.className}`}>{tag.text}</span>
													<strong className="autosign-log-item__name">{entry.courseName}</strong>
													<span className="autosign-log-item__time numeric-tabular">
														{formatShortTime(entry.at)}
													</span>
												</div>
												<p className="autosign-log-item__msg">
													{entry.message}
													{entry.stuSignId ? ` · 记录 ${entry.stuSignId}` : ""}
												</p>
											</li>
										);
									})}
								</ul>
							)}
						</div>
					</div>
				) : (
					<p className="autosign-hint">正在加载自动签到状态…</p>
				)}
			</div>
		</dialog>
	);
}
