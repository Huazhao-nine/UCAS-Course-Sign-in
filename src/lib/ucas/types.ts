export type ScheduleView = "day" | "week";

export type CourseIdentity = {
	courseId?: string;
	courseName: string;
	teacherName: string;
};

export type CourseItem = {
	id: string;
	uuid: string;
	courseId?: string;
	courseName: string;
	teacherName: string;
	classroom: string;
	weekDay: string;
	classBeginTime: string;
	classEndTime: string;
	signStatus: string;
	scheduleDate?: string;
};

export type CoursePeriodRange = {
	start: number;
	end: number;
};

export type WeekScheduleDay = {
	date: string;
	courses: CourseItem[];
};

export type QueryResponse = {
	date: string;
	total: number;
	courses: CourseItem[];
};

export type WeekResponse = {
	weekStart: string;
	weekEnd: string;
	total: number;
	days: WeekScheduleDay[];
};

export type DirectSignResponse = {
	success: boolean;
	message: string;
	upstreamStatus: string;
	result: {
		stuSignId: string;
		stuSignStatus: string;
	};
};

export type TimestampResponse = {
	success: boolean;
	timestamp?: number;
	message?: string;
};

export type UcasSession = {
	userId: string;
	sessionId: string;
};

export type RawUpstreamCourseItem = {
	id?: string;
	uuid?: string;
	courseId?: string | number;
	courseName?: string;
	teacherName?: string;
	classroom?: string;
	classRoom?: string;
	classroomName?: string;
	classRoomName?: string;
	location?: string;
	place?: string;
	address?: string;
	weekDay?: string;
	classBeginTime?: string;
	classEndTime?: string;
	signStatus?: string;
};
