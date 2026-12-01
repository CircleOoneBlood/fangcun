export function updateRepositoryPage(previous, page, incoming) {
  const repos = new Map((page === 1 ? [] : previous).map(repo => [repo.fullName, repo]));
  for (const repo of incoming) repos.set(repo.fullName, repo);
  return [...repos.values()];
}

export function matchingRepositories(repositories, query) {
  const name = query.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/?$/, '').replace(/\.git$/i, '').toLowerCase();
  return repositories.filter(repo => repo.fullName.toLowerCase().includes(name));
}
