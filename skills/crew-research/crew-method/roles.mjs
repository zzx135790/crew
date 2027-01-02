// 研究扩展自己的角色：守门者只判断，叩门人只提想法。硬约束按这些小标题分，改名前的叫法还认。
export const ROLES = {
  names: ['想法这条线', '守门者', '叩门人'],
  old: { '总 idea 者': '守门者', '方向的 idea 者': '叩门人' },
  covers: { '想法这条线': ['守门者', '叩门人'] },
};
export const roleOf = ({ st, id, role, way }) => (st.judge === id ? 'judge' : role === 'lead' ? null : way?.idea || way?.state === 'scout' ? 'idea' : null);
export const ownSections = (kind) => ({ judge: ['想法这条线', '守门者'], idea: ['想法这条线', '叩门人'] }[kind] || []);
