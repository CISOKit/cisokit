export type Problem = {code:string; message:string; fix:{href:string; label:string}};
export function ActionError({problem}:{problem:Problem}) {
  return <p role="alert">{problem.message} <a href={problem.fix.href}>{problem.fix.label}</a></p>;
}
