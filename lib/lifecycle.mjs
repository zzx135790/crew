import { randomBytes } from 'node:crypto';

// 独立于任务接续次数 starts 和交付轮次 rounds。用于拒绝过期命令，不作为授权凭据。
export const instanceTag = () => randomBytes(10).toString('hex');

export function guardActor(id, t, supplied) {
  if ((supplied || t?.strictInstance) && (!supplied || supplied !== t?.instance)) {
    throw new Error(`${id} 实例编号已过期或缺失。旧会话停止操作，接班者使用新开工包中的完整前缀`);
  }
}
