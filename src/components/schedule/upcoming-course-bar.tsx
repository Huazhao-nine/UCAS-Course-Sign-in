import {
	formatBeijingClockHM,
	formatCoursePeriods,
	formatMinutesLabel,
	formatTeacherNames,
	type HighlightScheduleSummary,
} from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type UpcomingCourseBarProps = {
	summary: HighlightScheduleSummary;
	loading: boolean;
	signingCourseUuid: string;
	onCourseSign: (course: CourseItem) => void;
};

function buildMetaLine(course: CourseItem): string {
	const parts = [formatCoursePeriods(course)];
	if (course.classroom) {
		parts.push(course.classroom);
	}
	const teachers = formatTeacherNames(course.teacherName, 2).short;
	if (teachers) {
		parts.push(teachers);
	}
	return parts.join(" · ");
}

export function UpcomingCourseBar({
	summary,
	loading,
	signingCourseUuid,
	onCourseSign,
}: UpcomingCourseBarProps) {
	const { openCourses, nextTodayCourse, todayTotal, todaySigned } = summary;

	if (openCourses.length > 0) {
		return (
			<section className="focus-banner focus-banner--open" aria-label="当前可签到课程">
				<div className="focus-banner__list">
					{openCourses.map(({ course, status }) => {
						const signing = signingCourseUuid === course.uuid;
						const remaining = status.minutesUntilClose
							? `距结束约 ${formatMinutesLabel(status.minutesUntilClose)}`
							: "签到进行中";
						return (
							<div key={`${course.id}-${course.uuid}`} className="focus-banner__item">
								<div className="focus-banner__info">
									<div className="focus-banner__eyebrow">
										<span className="focus-banner__dot" aria-hidden="true" />
										<span>当前可签到</span>
										<span className="focus-banner__meta">{remaining}</span>
									</div>
									<h3>{course.courseName || "未命名课程"}</h3>
									<p className="numeric-tabular">{buildMetaLine(course)}</p>
								</div>
								<button
									type="button"
									className="action-btn action-btn--primary focus-banner__cta"
									disabled={loading || signing}
									onClick={() => onCourseSign(course)}
								>
									{signing ? "签到中…" : "立即签到"}
								</button>
							</div>
						);
					})}
				</div>
			</section>
		);
	}

	if (nextTodayCourse) {
		const { course, status } = nextTodayCourse;
		const openAtText = status.window ? formatBeijingClockHM(status.window.openAt) : "";
		const waitText = status.minutesUntilOpen ? `距开签 ${formatMinutesLabel(status.minutesUntilOpen)}` : "";
		return (
			<section className="focus-banner focus-banner--upcoming" aria-label="今日下一节待签课程">
				<div className="focus-banner__item">
					<div className="focus-banner__info">
						<div className="focus-banner__eyebrow">
							<span>今日下一节</span>
							{openAtText ? <span className="focus-banner__meta">{openAtText} 开放签到</span> : null}
							{waitText ? <span className="focus-banner__meta">· {waitText}</span> : null}
						</div>
						<h3>{course.courseName || "未命名课程"}</h3>
						<p className="numeric-tabular">{buildMetaLine(course)}</p>
					</div>
					{todayTotal > 0 ? (
						<span className="focus-banner__counter">
							今日进度 {todaySigned}/{todayTotal}
						</span>
					) : null}
				</div>
			</section>
		);
	}

	if (todayTotal > 0 && todaySigned === todayTotal) {
		return (
			<section className="focus-banner focus-banner--done" aria-label="今日签到进度">
				<div className="focus-banner__done-row">
					<span className="focus-banner__check" aria-hidden="true">
						✓
					</span>
					<span>今日 {todayTotal} 门课程已全部完成签到</span>
				</div>
			</section>
		);
	}

	return null;
}
