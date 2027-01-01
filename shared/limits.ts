/** What the two budgets really allow: twice the amounts the person set while the 2× switch is on. */
export const limitsOf = (s: { fiveHours: number; week: number; double: boolean }) => ({ fiveHours: s.fiveHours * (s.double ? 2 : 1), week: s.week * (s.double ? 2 : 1) });
