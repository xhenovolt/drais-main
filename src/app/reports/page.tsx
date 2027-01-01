import { MenuHub } from '@/components/navigation/MenuHub';

export default function ReportsPage() {
  return (
    <MenuHub
      title="Reports"
      intro="Every report is made from your school's own records."
      empty="Your role has no reports. Ask your school's administrator."
      pick={[
        { heading: 'Learners and marks', keys: ['report-cards', 'report-cards-secular', 'report-cards-theology', 'results'] },
        { heading: 'Attendance', keys: ['att-reports', 'att-analysis', 'att-trends'] },
        { heading: 'Money', keys: ['income-statement', 'balance-sheet'] },
        { heading: 'Your own report', keys: ['custom-reports'] },
      ]}
    />
  );
}
