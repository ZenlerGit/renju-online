/**
 * 站点版本号 v主.次.部署次数，首页底部展示，刷新就能看出有没有更新。
 * 前两位大改版时手动改；最后一位是服务器的部署次数，由部署脚本打包时传进来，本机开发显示 dev。
 */
export const APP_VERSION = `v1.0.${import.meta.env.VITE_DEPLOY_NUMBER || 'dev'}`;
/** 这次部署的提交号，后台菜单底部显示，方便排查 */
export const APP_COMMIT: string = import.meta.env.VITE_DEPLOY_COMMIT || 'dev';
