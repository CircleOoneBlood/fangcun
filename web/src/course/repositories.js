export function updateRepositoryPage(previous, page, incoming) {
  const repos = new Map((page === 1 ? [] : previous).map(repo => [repo.fullName, repo]));
  for (const repo of incoming) repos.set(repo.fullName, repo);
  return [...repos.values()];
}

export function matchingRepositories(repositories, query) {
  const name = query.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/?$/, '').replace(/\.git$/i, '').toLowerCase();
  return repositories.filter(repo => [repo.fullName, bookTitle(repo)].some(label => label.toLowerCase().includes(name)));
}

export function bookTitle(book) {
  const fullName = book.fullName || book.repository || '';
  return book.displayName || book.name || fullName.replace(/\/$/, '').split('/').at(-1) || '共享笔记本';
}

export function availableBooks(items, connected) {
  return items.filter(book => book.isNotebook === true || book.fullName.toLowerCase() === (connected || '').toLowerCase());
}

export function joinLink(repository) {
  const name = (repository || '').replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'');
  return /^[a-z\d-]+\/[a-z\d_.-]+$/i.test(name) ? 'https://github.com/'+name : '';
}

export function sharingError(error, authorization = false) {
  let text = typeof error === 'string' ? error : error?.message || '操作未完成，请重试。';
  if (/Contents|对该仓库写入|向该仓库写入|仓库写入权限|分支保护|保护规则/.test(text)) return '当前账号无法向这个共享笔记本分享修改。请联系创建者检查编辑权限或共享设置。';
  if (/GitHub 仓库地址|owner\/repo|github\.com\/owner\/repo|OWNER\/REPO/i.test(text)) return '请粘贴完整的加入链接，或从列表选择共享笔记本。';
  if (/哈希|SHA-?1|Git tree|Git blob/i.test(text)) return '共享内容的完整性检查未通过。请重新查看修改后再试。';
  if(!authorization) {
    if(/令牌|凭据/.test(text)) return '账号授权未通过。请重新登录，或请笔记本创建者检查访问权限。';
    text=text.replace(/GitHub 仓库/g,'共享笔记本').replace(/GitHub/g,'共享服务');
  }
  return text.replace(/私有/g,'私密').replace(/GitHub 仓库|笔记仓库|仓库/g,'共享笔记本').replace(/远端/g,'共享本')
    .replace(/重新比较|重新对比|刷新预览|刷新查看差异|重新查看差异/g,'重新查看修改')
    .replace(/上传/g,'分享').replace(/拉取/g,'获取更新').replace(/提交说明/g,'修改说明')
    .replace(/提交/g,'保存').replace(/分支/g,'共享版本').replace(/同步/g,'共享');
}
