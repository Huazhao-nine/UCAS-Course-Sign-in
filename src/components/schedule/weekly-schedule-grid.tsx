import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { useCourseNote } from "@/lib/client/course-notes";
import {
	formatTeacherNames,
	formatWeekday,
	getCourseSignStatus,
	getCurrentPeriodNumber,
	layoutDayCourses,
	PERIODS,
	toDateInput,
	type PositionedCourse,
} from "@/lib/ucas/schedule";
import type { CourseItem, WeekScheduleDay } from "@/lib/ucas/types";

type WeeklyScheduleGridProps = {
	weeklyDays: WeekScheduleDay[];
	account: string;
	selectedDate: string;
	todayDate: string;
	nowMs: number;
	loading: boolean;
	signingCourseUuid: string;
	queryAttempted: boolean;
	isAutoSignEnabled?: (course: CourseItem) => boolean;
	onCourseSign: (course: CourseItem) => void;
	onCourseSelect: (course: CourseItem) => void;
};

function getLaneStyle(dayIndex: number, item: PositionedCourse): CSSProperties {
	const base: CSSProperties = {
		gridColumn: dayIndex + 2,
		gridRow: `${item.range.start + 1} / ${item.range.end + 2}`,
	};

	if (item.laneCount <= 1) {
		return base;
	}

	const gapPx = 3;
	const insetPx = 3;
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

type WeeklyCourseCardProps = {
	item: PositionedCourse;
	dayIndex: number;
	dayDate: string;
	account: string;
	nowMs: number;
	loading: boolean;
	signingCourseUuid: string;
	autoSigned: boolean;
	onCourseSign: (course: CourseItem) => void;
	onCourseSelect: (course: CourseItem) => void;
};

function WeeklyCourseCard({
	item,
	dayIndex,
	dayDate,
	account,
	nowMs,
	loading,
	signingCourseUuid,
	autoSigned,
	onCourseSign,
	onCourseSelect,
}: WeeklyCourseCardProps) {
	const { course, laneCount } = item;
	const note = useCourseNote(account, course);
	const signStatus = getCourseSignStatus(course, dayDate, nowMs);
	const signing = signingCourseUuid === course.uuid;
	const teachers = formatTeacherNames(course.teacherName, laneCount > 1 ? 1 : 2);
	const isOpen = signStatus.phase === "open";
	const isSigned = signStatus.phase === "signed";
	const isCompactSpan = item.range.end - item.range.start === 0;

	const phaseClass = {
		signed: "cal-card--signed",
		open: "cal-card--open",
		upcoming: "cal-card--upcoming",
		ended: "cal-card--ended",
		unknown: "cal-card--upcoming",
	}[signStatus.phase];

	return (
		<article
			style={getLaneStyle(dayIndex, item)}
			className={`weekly-grid-course ${laneCount > 1 ? "weekly-grid-course--split" : ""}`}
		>
			<div
				role="button"
				tabIndex={0}
				className={`cal-card ${phaseClass} ${isCompactSpan ? "cal-card--tight" : ""}`}
				aria-label={`${course.courseName || "未命名课程"}，点击查看详情`}
				onClick={() => onCourseSelect(course)}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						onCourseSelect(course);
					}
				}}
			>
				<div className="cal-card__top">
					<h3 title={course.courseName || ""}>{course.courseName || "--"}</h3>
					<div className="cal-card__marks">
						{autoSigned ? (
							<span className="cal-card__auto-tag" title="已加入自动签到" aria-label="自动签到">
								自
							</span>
						) : null}
						{note ? <span className="cal-card__note-dot" title="有课程备注" aria-label="有备注" /> : null}
						{isSigned ? (
							<span className="cal-card__check" title="已签到" aria-label="已签到">
								✓
							</span>
						) : isOpen ? (
							<span className="cal-card__live-tag">可签</span>
						) : null}
					</div>
				</div>

				{course.classroom ? (
					<p className="cal-card__meta" title={course.classroom}>
						{course.classroom}
					</p>
				) : null}

				{teachers.short ? (
					<p className="cal-card__teacher" title={teachers.full}>
						{teachers.short}
					</p>
				) : null}

				{isOpen ? (
					<button
						type="button"
						className="cal-card__sign-btn"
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

export function WeeklyScheduleGrid({
	weeklyDays,
	account,
	selectedDate,
	todayDate,
	nowMs,
	loading,
	signingCourseUuid,
	queryAttempted,
	isAutoSignEnabled,
	onCourseSign,
	onCourseSelect,
}: WeeklyScheduleGridProps) {
	const scrollWrapRef = useRef<HTMLDivElement>(null);
	const cornerRef = useRef<HTMLDivElement>(null);
	const focusDayRef = useRef<HTMLDivElement>(null);

	const laidOutDays = useMemo(
		() =>
			weeklyDays.map((day) => ({
				...day,
				dayInput: toDateInput(day.date),
				layout: layoutDayCourses(day.courses),
			})),
		[weeklyDays],
	);

	const hasWeeklyCourses = laidOutDays.some((day) => day.courses.length > 0);
	const hasWeekendCourses = laidOutDays.slice(5).some((day) => day.layout.positioned.length > 0);
	const hasEveningCourses = laidOutDays.some((day) =>
		day.layout.positioned.some((item) => item.range.end >= 10),
	);
	const weekAnchorKey = weeklyDays[0]?.date ?? "";
	const weekContainsToday = laidOutDays.some((day) => day.dayInput === todayDate);
	const currentPeriod = weekContainsToday ? getCurrentPeriodNumber(nowMs) : null;
	const focusDate = weekContainsToday ? todayDate : selectedDate;

	useEffect(() => {
		const container = scrollWrapRef.current;
		const focusHeader = focusDayRef.current;
		if (!container || !focusHeader || container.scrollWidth <= container.clientWidth) {
			return;
		}
		const stickyWidth = cornerRef.current?.offsetWidth ?? 58;
		const targetLeft = Math.max(0, focusHeader.offsetLeft - stickyWidth);
		container.scrollTo({ left: targetLeft, behavior: "smooth" });
	}, [weekAnchorKey, focusDate, hasWeeklyCourses]);

	if (!hasWeeklyCourses) {
		return (
			<div className="empty-state-card">
				<p>{queryAttempted ? "本周暂无课程数据" : "查询后显示本周课表"}</p>
				<p className="empty-state-card__hint">
					{queryAttempted
						? "检查所选日期所在周是否为上课周，并确认学号与密码正确"
						: "在上方输入学号和密码，点击「查询课表」即可加载"}
				</p>
			</div>
		);
	}

	return (
		<div ref={scrollWrapRef} className="weekly-schedule-wrap" aria-label="本周课程时间表">
			<div
				className="weekly-schedule-grid"
				data-compact-weekend={!hasWeekendCourses ? "true" : undefined}
				data-compact-evening={!hasEveningCourses ? "true" : undefined}
			>
				<div ref={cornerRef} className="weekly-schedule-corner">
					节次
				</div>
				{laidOutDays.map((day, index) => {
					const isToday = day.dayInput === todayDate;
					const isSelected = day.dayInput === selectedDate;
					const isFocus = day.dayInput === focusDate;
					const isCompactDay = !hasWeekendCourses && index >= 5;
					return (
						<div
							key={day.date}
							ref={isFocus ? focusDayRef : undefined}
							className={`weekly-schedule-day-header ${isToday ? "weekly-schedule-day-header--today" : ""} ${!isToday && isSelected ? "weekly-schedule-day-header--selected" : ""} ${isCompactDay ? "weekly-schedule-day-header--quiet" : ""}`}
							style={{ gridColumn: index + 2 }}
						>
							<strong>
								{formatWeekday(day.date)}
								{isToday ? <em className="day-today-tag">今</em> : null}
							</strong>
							<span className="numeric-tabular">{day.dayInput.slice(5).replace("-", "/")}</span>
						</div>
					);
				})}
				{PERIODS.map((period) => {
					const isBreakAfter = period.n === 4 || period.n === 9;
					const isNow = currentPeriod === period.n;
					const isCompactRow = !hasEveningCourses && period.n >= 10;
					return (
						<div
							key={period.n}
							className={`weekly-schedule-period ${isBreakAfter ? "schedule-break-after" : ""} ${isNow ? "weekly-schedule-period--now" : ""} ${isCompactRow ? "weekly-schedule-period--compact" : ""}`}
							style={{ gridRow: period.n + 1 }}
						>
							<strong>{period.n}</strong>
							{!isCompactRow ? <span className="numeric-tabular">{period.t.split("-")[0]}</span> : null}
						</div>
					);
				})}
				{PERIODS.flatMap((period) => {
					const isBreakAfter = period.n === 4 || period.n === 9;
					return laidOutDays.map((day, index) => (
						<div
							key={`${day.date}-line-${period.n}`}
							className={`weekly-schedule-line ${isBreakAfter ? "schedule-break-after" : ""} ${day.dayInput === todayDate ? "weekly-schedule-line--today" : ""}`}
							style={{ gridColumn: index + 2, gridRow: period.n + 1 }}
						/>
					));
				})}
				{laidOutDays.flatMap((day, dayIndex) =>
					day.layout.positioned.map((item) => (
						<WeeklyCourseCard
							key={`${day.date}-${item.course.id}-${item.course.uuid}`}
							item={item}
							dayIndex={dayIndex}
							dayDate={day.dayInput}
							account={account}
							nowMs={nowMs}
							loading={loading}
							signingCourseUuid={signingCourseUuid}
							autoSigned={isAutoSignEnabled ? isAutoSignEnabled(item.course) : false}
							onCourseSign={onCourseSign}
							onCourseSelect={onCourseSelect}
						/>
					)),
				)}
			</div>
		</div>
	);
}
