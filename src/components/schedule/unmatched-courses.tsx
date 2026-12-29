import { formatTeacherNames } from "@/lib/ucas/schedule";
import type { CourseItem } from "@/lib/ucas/types";

type UnmatchedCoursesProps = {
	courses: CourseItem[];
	onCourseSelect: (course: CourseItem) => void;
};

export function UnmatchedCourses({ courses, onCourseSelect }: UnmatchedCoursesProps) {
	if (courses.length === 0) {
		return null;
	}

	return (
		<section aria-label="未排入课表的课程" className="unmatched-courses">
			<p className="unmatched-courses__title">其他未匹配标准节次的课程</p>
			<ul className="unmatched-courses__list">
				{courses.map((course, index) => {
					const teachers = formatTeacherNames(course.teacherName, 2);
					return (
						<li key={`${course.id}-${course.uuid}-${index}`}>
							<button
								type="button"
								className="unmatched-courses__item"
								onClick={() => onCourseSelect(course)}
							>
								<span className="unmatched-courses__name">{course.courseName || "未命名课程"}</span>
								{teachers.short ? (
									<span className="unmatched-courses__meta">{teachers.short}</span>
								) : null}
							</button>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
