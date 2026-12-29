import type { CSSProperties } from "react";
import { useCourseNote } from "@/lib/client/course-notes";
import {
	formatBeijingClockHM,
	formatCoursePeriods,
	formatTeacherNames,
	getCourseSignStatus,
	getCurrentPeriodNumber,
	PERIODS,
	type PositionedCourse,
} from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type DailyScheduleGridProps = {
	positioned: PositionedCourse[];
	totalFilteredCount: number;
	account: string;
	selectedDate: string;
	todayDate: string;
	nowMs: number;
	loading: boolean;
	signingCourseUuid: string;
	queryAttempted: boolean;
	emptyHelpText: string;
	isAutoSignEnabled?: (course: CourseItem) => boolean;
	onCourseSign: (course: CourseItem) => void;
	onCourseSelect: (course: CourseItem) => void;
};

function getDailyLaneStyle(item: PositionedCourse): CSSProperties {
	const base: CSSProperties = {
		gridRow: `${item.range.start} / ${item.range.end + 1}`,
	};

	if (item.laneCount <= 1) {
		return base;
	}

	const gapPx = 6;
	const insetPx = 5;
	const totalGap = insetPx * 2 + gapPx * (item.laneCount - 1);
	const laneExpr = `(100% - ${totalGap}px) / ${item.laneCount}`;

	return {
		...base,
		justifySelf: "start",
		width: `calc(${laneExpr})`,
		marginInlineStart: `calc(${insetPx}px + (${laneExpr} + ${gapPx}px) * ${item.laneIndex})`,
		marginInlineEnd: 0,
	};
}

function DailyCourseCard({
	item,
	account,
	selectedDate,
	todayDate,
	nowMs,
	loading,
	signingCourseUuid,
	autoSigned,
	onCourseSign,
	onCourseSelect,
}: {
	item: PositionedCourse;
	account: string;
	selectedDate: string;
	todayDate: string;
	nowMs: number;
	loading: boolean;
	signingCourseUuid: string;
	autoSigned: boolean;
	onCourseSign: (course: CourseItem) => void;
	onCourseSelect: (course: CourseItem) => void;
}) {
	const { course, laneCount } = item;
	const note = useCourseNote(account, course);
	const signStatus = getCourseSignStatus(course, selectedDate, nowMs);
	const signing = signingCourseUuid === course.uuid;
	const teachers = formatTeacherNames(course.teacherName, laneCount > 1 ? 2 : 3);
	const isOpen = signStatus.phase === "open";

	const phaseClass = {
		signed: "cal-card--signed",
		open: "cal-card--open",
		upcoming: "cal-card--upcoming",
		ended: "cal-card--ended",
		unknown: "cal-card--upcoming",
	}[signStatus.phase];

	const statusText =
		signStatus.phase === "signed"
			? "已签到"
			: signStatus.phase === "open"
				? "可签到"
				: signStatus.phase === "upcoming" && signStatus.courseDate === todayDate && signStatus.window
					? `${formatBeijingClockHM(signStatus.window.openAt)} 开签`
					: signStatus.phase === "ended"
						? "已结束"
						: "未开始";

	return (
		<article style={getDailyLaneStyle(item)} className="daily-schedule-course-wrap">
			<div
				role="button"
				tabIndex={0}
				className={`cal-card cal-card--daily ${phaseClass}`}
				aria-label={`${course.courseName || "未命名课程"}，点击查看详情`}
				onClick={() => onCourseSelect(course)}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						onCourseSelect(course);
					}
				}}
			>
				<div className="cal-card__daily-body">
					<div className="cal-card__top">
						<h3 title={course.courseName || ""}>{course.courseName || "--"}</h3>
						<div className="cal-card__marks">
							{autoSigned ? (
								<span className="cal-card__auto-tag" title="已加入自动签到" aria-label="自动签到">
									自
								</span>
							) : null}
							{note ? <span className="cal-card__note-dot" title="有课程备注" aria-label="有备注" /> : null}
							<span className="cal-card__status-label">{statusText}</span>
						</div>
					</div>
					<p className="cal-card__daily-meta" title={teachers.full}>
						<span>{formatCoursePeriods(course)}</span>
						{course.classroom ? <span> · {course.classroom}</span> : null}
						{teachers.short ? <span> · {teachers.short}</span> : null}
					</p>
				</div>

				{isOpen ? (
					<button
						type="button"
						className="action-btn action-btn--primary cal-card__daily-cta"
						disabled={loading || signing}
						onClick={(event) => {
							event.stopPropagation();
							onCourseSign(course);
						}}
					>
						{signing ? "签到中…" : "立即签到"}
					</button>
				) : null}
			</div>
		</article>
	);
}

export function DailyScheduleGrid({
	positioned,
	totalFilteredCount,
	account,
	selectedDate,
	todayDate,
	nowMs,
	loading,
	signingCourseUuid,
	queryAttempted,
	emptyHelpText,
	isAutoSignEnabled,
	onCourseSign,
	onCourseSelect,
}: DailyScheduleGridProps) {
	if (totalFilteredCount === 0) {
		return (
			<div className="empty-state-card">
				<p>{queryAttempted ? "当天暂无课程数据" : "查询后显示当日课表"}</p>
				<p className="empty-state-card__hint">
					{queryAttempted ? emptyHelpText : "在上方输入学号和密码，点击「查询当天」即可加载"}
				</p>
			</div>
		);
	}

	const currentPeriod = selectedDate === todayDate ? getCurrentPeriodNumber(nowMs) : null;
	const hasEveningCourses = positioned.some((item) => item.range.end >= 10);

	return (
		<div className="daily-schedule-wrap">
			<div className="daily-schedule-header">
				<span>节次</span>
				<span>当日安排</span>
			</div>
			<div
				className="daily-schedule-grid"
				data-compact-evening={!hasEveningCourses ? "true" : undefined}
			>
				{PERIODS.map((period) => {
					const isBreakAfter = period.n === 4 || period.n === 9;
					const isNow = currentPeriod === period.n;
					const isCompactRow = !hasEveningCourses && period.n >= 10;
					return (
						<div
							key={period.n}
							className={`daily-schedule-period ${isBreakAfter ? "schedule-break-after" : ""} ${isNow ? "daily-schedule-period--now" : ""} ${isCompactRow ? "daily-schedule-period--compact" : ""}`}
							style={{ gridRow: period.n }}
						>
							<strong>第 {period.n} 节</strong>
							{!isCompactRow ? <span className="numeric-tabular">{period.t}</span> : null}
						</div>
					);
				})}
				{PERIODS.map((period) => {
					const isBreakAfter = period.n === 4 || period.n === 9;
					return (
						<div
							key={`line-${period.n}`}
							className={`daily-schedule-line ${isBreakAfter ? "schedule-break-after" : ""}`}
							style={{ gridRow: period.n }}
						/>
					);
				})}
				{positioned.map((item) => (
					<DailyCourseCard
						key={`${item.course.id}-${item.course.uuid}`}
						item={item}
						account={account}
						selectedDate={selectedDate}
						todayDate={todayDate}
						nowMs={nowMs}
						loading={loading}
						signingCourseUuid={signingCourseUuid}
						autoSigned={isAutoSignEnabled ? isAutoSignEnabled(item.course) : false}
						onCourseSign={onCourseSign}
						onCourseSelect={onCourseSelect}
					/>
				))}
			</div>
		</div>
	);
}
