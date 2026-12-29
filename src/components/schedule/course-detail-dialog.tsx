"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
	getCourseNoteStorageKey,
	MAX_NOTE_LENGTH,
	useCourseNote,
	writeCourseNote,
} from "@/lib/client/course-notes";
import {
	formatBeijingClockHM,
	formatCoursePeriods,
	formatMinutesLabel,
	formatTeacherNames,
	formatWeekday,
	getCourseSignStatus,
	toYyyyMMdd,
} from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type CourseDetailDialogProps = {
	course: CourseItem;
	account: string;
	fallbackDate: string;
	nowMs: number;
	loading: boolean;
	signingCourseUuid: string;
	autoSignUnlocked?: boolean;
	autoSignEnabled?: boolean;
	autoSignBusy?: boolean;
	onToggleAutoSign?: (course: CourseItem, enabled: boolean) => void;
	onCourseSign: (course: CourseItem) => void;
	onClose: () => void;
};

export function CourseDetailDialog({
	course,
	account,
	fallbackDate,
	nowMs,
	loading,
	signingCourseUuid,
	autoSignUnlocked = false,
	autoSignEnabled = false,
	autoSignBusy = false,
	onToggleAutoSign,
	onCourseSign,
	onClose,
}: CourseDetailDialogProps) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const titleId = useId();

	const storageKey = account ? getCourseNoteStorageKey(account, course) : "";
	const savedNote = useCourseNote(account, course);
	const [draft, setDraft] = useState(savedNote);
	const [noteFeedback, setNoteFeedback] = useState<{ kind: "saved" | "error"; text: string } | null>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (dialog && !dialog.open) {
			dialog.showModal();
		}
	}, []);

	const signStatus = getCourseSignStatus(course, fallbackDate, nowMs);
	const teachers = formatTeacherNames(course.teacherName, 100);
	const signing = signingCourseUuid === course.uuid;
	const courseDate = signStatus.courseDate;
	const weekday = formatWeekday(toYyyyMMdd(courseDate));

	const badgeConfig = {
		signed: { label: "已签到", className: "detail-badge--signed" },
		open: { label: "可签到", className: "detail-badge--open" },
		upcoming: { label: "未开始", className: "detail-badge--upcoming" },
		ended: { label: "已结束", className: "detail-badge--ended" },
		unknown: { label: "未签到", className: "detail-badge--upcoming" },
	}[signStatus.phase];

	const signWindowText = signStatus.window
		? `${formatBeijingClockHM(signStatus.window.openAt)} – ${formatBeijingClockHM(signStatus.window.closeAt)}`
		: "暂无时间信息";

	const handleSaveNote = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!storageKey) return;
		const ok = writeCourseNote(storageKey, draft);
		if (!ok) {
			setNoteFeedback({ kind: "error", text: "浏览器暂时无法保存备注，请重试。" });
			return;
		}
		setNoteFeedback({ kind: "saved", text: draft.trim() ? "备注已保存到当前浏览器" : "备注已清空" });
	};

	const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
		if (event.target === dialogRef.current) {
			dialogRef.current.close();
		}
	};

	return (
		<dialog
			ref={dialogRef}
			className="course-detail-dialog"
			aria-labelledby={titleId}
			onClose={onClose}
			onClick={handleBackdropClick}
		>
			<div className="course-detail-dialog__inner">
				<header className="course-detail-dialog__header">
					<div className="course-detail-dialog__title-block">
						<span className={`detail-badge ${badgeConfig.className}`}>{badgeConfig.label}</span>
						<h3 id={titleId}>{course.courseName || "未命名课程"}</h3>
					</div>
					<button
						type="button"
						className="course-detail-dialog__close"
						aria-label="关闭课程详情"
						onClick={() => dialogRef.current?.close()}
					>
						×
					</button>
				</header>

				<dl className="course-detail-meta">
					<div className="course-detail-meta__row">
						<dt>上课时间</dt>
						<dd className="numeric-tabular">
							{courseDate} {weekday} · {formatCoursePeriods(course)}
						</dd>
					</div>

					<div className="course-detail-meta__row">
						<dt>授课教师</dt>
						<dd>
							{teachers.list.length > 0 ? (
								<div className="teacher-tag-list">
									{teachers.list.map((name) => (
										<span key={name} className="teacher-tag">
											{name}
										</span>
									))}
								</div>
							) : (
								<span className="text-[color:var(--muted)]">未标注</span>
							)}
						</dd>
					</div>

					{course.classroom ? (
						<div className="course-detail-meta__row">
							<dt>上课教室</dt>
							<dd>{course.classroom}</dd>
						</div>
					) : null}

					<div className="course-detail-meta__row">
						<dt>签到窗口</dt>
						<dd className="numeric-tabular">
							{signWindowText}
							{signStatus.phase === "open" && signStatus.minutesUntilClose
								? `（剩余约 ${formatMinutesLabel(signStatus.minutesUntilClose)}）`
								: signStatus.phase === "upcoming" && signStatus.minutesUntilOpen && signStatus.minutesUntilOpen < 24 * 60
									? `（${formatMinutesLabel(signStatus.minutesUntilOpen)}后开放）`
									: ""}
						</dd>
					</div>
				</dl>

				<div className="course-detail-sign-box">
					{signStatus.phase === "signed" ? (
						<p className="course-detail-sign-box__status course-detail-sign-box__status--signed">
							✓ 本节课已完成签到
						</p>
					) : signStatus.phase === "open" ? (
						<button
							type="button"
							className="action-btn action-btn--primary course-detail-sign-box__btn"
							disabled={loading || signing}
							onClick={() => onCourseSign(course)}
						>
							{signing ? "正在签到…" : "立即签到"}
						</button>
					) : (
						<p className="course-detail-sign-box__status">
							{signStatus.phase === "upcoming" && signStatus.window
								? `将于 ${formatBeijingClockHM(signStatus.window.openAt)} 开放签到（开课前 30 分钟至下课前可签）`
								: signStatus.phase === "ended"
									? "本节课签到时间已结束"
									: "当前暂不支持直接签到"}
						</p>
					)}
				</div>

				{autoSignUnlocked && onToggleAutoSign ? (
					<div className="course-detail-autosign">
						<div>
							<strong>自动签到</strong>
							<span>{autoSignEnabled ? "已加入自动签到白名单（跨周生效）" : "默认不自动签到，勾选后加入白名单"}</span>
						</div>
						<button
							type="button"
							role="switch"
							aria-checked={autoSignEnabled}
							disabled={autoSignBusy}
							className={`autosign-switch ${autoSignEnabled ? "autosign-switch--on" : ""}`}
							onClick={() => onToggleAutoSign(course, !autoSignEnabled)}
						>
							<span className="autosign-switch__thumb" />
						</button>
					</div>
				) : null}

				{account ? (
					<form className="course-detail-note" onSubmit={handleSaveNote}>
						<div className="course-detail-note__header">
							<label htmlFor={`${titleId}-note`}>课程备注</label>
							<span>同门课程跨周共享 · 仅存本地</span>
						</div>
						<textarea
							id={`${titleId}-note`}
							className="focus-ring input-surface"
							placeholder="例如：第 16 周随堂测验、需要带实验报告…"
							rows={3}
							maxLength={MAX_NOTE_LENGTH}
							value={draft}
							onChange={(event) => {
								setDraft(event.target.value);
								if (noteFeedback) setNoteFeedback(null);
							}}
						/>
						<div className="course-detail-note__footer">
							<span
								className={
									noteFeedback?.kind === "error"
										? "course-detail-note__msg course-detail-note__msg--error"
										: "course-detail-note__msg"
								}
								role={noteFeedback?.kind === "error" ? "alert" : "status"}
							>
								{noteFeedback?.text ?? ""}
							</span>
							<button type="submit" className="action-btn action-btn--secondary min-h-9 rounded-lg px-3.5 text-xs font-semibold">
								保存备注
							</button>
						</div>
					</form>
				) : null}
			</div>
		</dialog>
	);
}
