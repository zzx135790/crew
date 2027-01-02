// 这个目录里的纯函数文件从这里取 crew 的文字工具。crew 加载扩展时交进来一次（cli.mjs），单测里自己交一次。
// 不相对引用 crew 的文件：技能装在哪里都能用。
export let sections, findSection, firstLine, isSelf;
export const bind = (core) => { ({ sections, findSection, firstLine, isSelf } = core); };
