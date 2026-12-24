// Reserved domains for synthetic identities only.
export function testAddress(local, domain="example.test") {
  if (!["example.test","example.com","other.test"].includes(domain.toLowerCase())) throw Error("Unexpected fixture domain");
  return [local,domain].join("@");
}
