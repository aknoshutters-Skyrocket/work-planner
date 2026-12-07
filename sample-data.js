// Demo data with made-up names and amounts. Used until a real Google Sheet
// is connected, so the public repo never contains anyone's real plans.
window.SAMPLE_DATA = function () {
  const pad = (n) => String(n).padStart(2, "0");
  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  return {
    tasks: [
      { id: "T001", date: day(0), title: "Client A wedding teaser: stabilise all clips", priority: "urgent", pillar: "Cash", block: "A", status: "todo", notes: "Deliver by Wednesday" },
      { id: "T002", date: day(0), title: "Send invoice to Client B", priority: "urgent", pillar: "Cash", block: "B", status: "done", notes: "" },
      { id: "T003", date: day(0), title: "Write script for channel video #1", priority: "normal", pillar: "Channel", block: "C", status: "todo", notes: "Hook in first 5 seconds" },
      { id: "T004", date: day(0), title: "Call 5 shops without a website", priority: "normal", pillar: "Bridge", block: "B", status: "todo", notes: "" },
      { id: "T005", date: day(-1), title: "Export product photos for catalogue", priority: "normal", pillar: "Cash", block: "A", status: "todo", notes: "" },
      { id: "T006", date: day(1), title: "Client A teaser: colour + music", priority: "urgent", pillar: "Cash", block: "A", status: "todo", notes: "" },
      { id: "T007", date: day(1), title: "Events app: list core screens", priority: "normal", pillar: "Apps", block: "C", status: "todo", notes: "" },
      { id: "T008", date: day(2), title: "Shoot channel video #1", priority: "urgent", pillar: "Channel", block: "C", status: "todo", notes: "" },
      { id: "T009", date: day(3), title: "Python practice: lists and loops", priority: "normal", pillar: "Learning", block: "C", status: "todo", notes: "" },
      { id: "T010", date: day(5), title: "Pitch marketing videos to website client", priority: "normal", pillar: "Bridge", block: "B", status: "todo", notes: "" },
      { id: "T011", date: day(9), title: "Swayamvar app: data model", priority: "normal", pillar: "Apps", block: "C", status: "todo", notes: "" },
      { id: "T012", date: "", title: "Read a book on storytelling", priority: "low", pillar: "Learning", block: "Any", status: "todo", notes: "" },
    ],
    money: [
      { id: "M001", date: day(0), type: "out", party: "Studio rent", amount: 12000, status: "pending", notes: "" },
      { id: "M002", date: day(2), type: "in", party: "Client A teaser", amount: 15000, status: "pending", notes: "On delivery" },
      { id: "M003", date: day(-2), type: "in", party: "Client B photos", amount: 8000, status: "received", notes: "" },
      { id: "M004", date: day(4), type: "out", party: "Software subscription", amount: 1500, status: "pending", notes: "" },
      { id: "M005", date: day(6), type: "out", party: "Equipment EMI", amount: 4000, status: "pending", notes: "" },
    ],
    habits: [
      { id: "H1", name: "Language app", minutes: 15, every_days: 1, start_date: day(-30), block: "Morning", active: "yes" },
      { id: "H2", name: "Gimbal practice", minutes: 90, every_days: 1, start_date: day(-30), block: "Gimbal", active: "yes" },
      { id: "H3", name: "Photo culling", minutes: 30, every_days: 1, start_date: day(-30), block: "Night", active: "yes" },
      { id: "H4", name: "Publish long video", minutes: 180, every_days: 3, start_date: day(0), block: "C", active: "yes" },
    ],
    habitLog: [{ date: day(0), habit_id: "H1", done: "yes" }],
    pillars: [
      { id: "Cash", name: "Cash this month", color: "#FFB020", goal: "Clear all payments by month end", progress: 35, next_step: "Deliver Client A teaser" },
      { id: "Channel", name: "YouTube channel", color: "#8B5CF6", goal: "1 long video every 3 days", progress: 10, next_step: "Script video #1" },
      { id: "Apps", name: "Two apps", color: "#3D7BFF", goal: "Launch in 3 months", progress: 5, next_step: "List core screens" },
      { id: "Bridge", name: "Bridge income", color: "#20C997", goal: "First website client", progress: 0, next_step: "Call 5 shops" },
      { id: "Learning", name: "Learning", color: "#06B6D4", goal: "Python basics", progress: 15, next_step: "Lists and loops" },
    ],
    blocks: [
      { code: "Morning", start: "10:00", end: "10:15", label: "Language app" },
      { code: "A", start: "10:15", end: "12:45", label: "Block A: client work" },
      { code: "Lunch", start: "12:45", end: "13:30", label: "Lunch" },
      { code: "Gimbal", start: "13:30", end: "15:00", label: "Gimbal practice" },
      { code: "B", start: "15:00", end: "18:00", label: "Block B: calls, sales, admin" },
      { code: "Break", start: "18:00", end: "18:30", label: "Break" },
      { code: "C", start: "18:30", end: "20:30", label: "Block C: learning or build" },
      { code: "Dinner", start: "20:30", end: "21:15", label: "Dinner" },
      { code: "Night", start: "21:15", end: "22:00", label: "Culling + 10 PM review" },
    ],
    notes: [{ date: day(0), text: "Idea: film gimbal practice as behind-the-scenes content." }],
  };
};
