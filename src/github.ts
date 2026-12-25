/** GitHub's API for one repository, with a key that may only write issues there. */
export type GitHub = (path: string, body: unknown) => Promise<{ status: number; data: any }>;

export function gitHub(token: string, repo: string): GitHub {
  return async (path, body) => {
    const answer = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "pixel-rpg-server",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify(body),
    });
    return { status: answer.status, data: await answer.json().catch(() => null) };
  };
}
