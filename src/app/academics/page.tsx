import { MenuHub } from '@/components/navigation/MenuHub';

export default function AcademicsPage() {
  return (
    <MenuHub
      title="Academics"
      intro="Classes, subjects, marks and report cards."
      empty="Your role has no academic pages. Ask your school's administrator."
      pick={[
        { heading: 'Set up', keys: ['classes', 'streams', 'subjects', 'allocations', 'curriculums', 'academic-years', 'terms', 'timetable'] },
        { heading: 'Marks', keys: ['exams', 'results', 'report-cards', 'deadlines', 'promotions'] },
      ]}
    />
  );
}
