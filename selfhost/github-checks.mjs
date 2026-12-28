// Explicit opt-in. No operator or provider supplied URL, redirects or response text.
export function githubReader(env, request = fetch) {
  if (!env.GITHUB_ORG && !env.GITHUB_REPOS) return null;
  const org = env.GITHUB_ORG || "";
  const repos = [...new Set((env.GITHUB_REPOS || "").split(",").map(s=>s.trim()))];
  async function read(path) {
    if (!env.GITHUB_TOKEN || !/^[a-z0-9][a-z0-9-]{0,38}$/i.test(org) ||
      repos.length > 20 || repos.some(r=>!/^[a-z0-9_-][\w.-]{0,99}$/i.test(r))) throw Error("Configuration");
    const response = await request("https://api.github.com/"+path, {
      method:"GET", redirect:"error", signal:AbortSignal.timeout(6000),
      headers:{Authorization:"Bearer "+env.GITHUB_TOKEN, Accept:"application/vnd.github+json"},
    });
    if ([401,403].includes(response.status)) throw Error("Permission");
    if (!response.ok || response.redirected || ![200,204].includes(response.status)) throw Error("Unavailable");
    return response;
  }
  return async id => {
    if (id === "mfa") return [(await (await read("orgs/"+org)).json()).two_factor_requirement_enabled];
    return Promise.all(repos.map(async repo => {
      const path = "repos/"+org+"/"+repo;
      if (id === "alerts") return (await read(path+"/vulnerability-alerts")).status === 204;
      const info = await (await read(path)).json();
      if (id === "scanning") {
        const state = info.security_and_analysis?.secret_scanning?.status;
        return state === undefined ? undefined : state === "enabled";
      }
      if (typeof info.default_branch!=="string" || !info.default_branch || [".",".."].includes(info.default_branch)) throw Error("Branch");
      const policy = await (await read(path+"/branches/"+encodeURIComponent(info.default_branch)+"/protection")).json();
      return policy.required_pull_request_reviews?.required_approving_review_count >= 1;
    }));
  };
}

export const githubChecks = [
  ["mfa","Organization requires two-factor sign-in","Privileged access"],
  ["review","Default branches require approval","Change review"],
  ["scanning","Secret scanning is enabled","Secure configuration"],
  ["alerts","Dependency alerts are enabled","Secure configuration"],
].map(([key,label,requirement])=>({
  id:"github-"+key, collector:"github", label, requirement, scope:key==="mfa"?"Configured organization":"Explicitly listed repositories",
  async run({github}) {
    if (!github) return {result:"Not run",detail:"Add a GitHub connection to run this check"};
    try {
      const values = await github(key);
      if (!values.length || values.some(v=>typeof v !== "boolean")) throw Error("Permission");
      const failures = values.filter(v=>!v).length;
      return {result:failures?"Failed":"Passed",total:values.length,failures,detail:failures+" of "+values.length+" need review"};
    } catch (error) {
      return {result:"Error",detail:error.message==="Permission"?"Permission missing for this check":"Check could not complete"};
    }
  },
}));
export const githubControls = githubChecks.map(c=>({
  key:c.id, title:c.label, requirements:[c.requirement], cadenceDays:1, check:c.id, procedure:"Check the configured GitHub organization and repository settings.",
}));
