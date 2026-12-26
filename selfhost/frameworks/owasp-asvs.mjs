// OWASP Application Security Verification Standard 4.0.3, all 14 chapters with their key
// verification areas. Titles and summaries are original plain-English paraphrases.
// Each row: [code, title, summary, shared control keys].
export const owaspAsvs = {
  id: "owasp_asvs",
  name: "OWASP Application Security Verification Standard",
  shortName: "OWASP ASVS",
  version: "4.0.3",
  description: "Fourteen chapters of checks for web applications and APIs, from architecture to configuration. Gives engineering teams a testable bar for secure software.",
  category: "Cloud & AppSec",
  recommended: false,
  groups: [
    ["V1 Architecture, design and threat modeling", [
      ["V1.1", "Secure development lifecycle", "Use a secure development process with threat modeling for every significant change.", "OPS-12 APP-05"],
      ["V1.2", "Authentication architecture", "Use one vetted, central sign-in mechanism with low privilege service accounts.", "ACC-06 APP-02"],
      ["V1.4", "Access control architecture", "Enforce access checks on a trusted server layer, denying by default.", "ACC-07 APP-03"],
      ["V1.6", "Cryptographic architecture", "Manage keys with a clear policy and keep them out of reach of the application code.", "DAT-02 APP-04"],
      ["V1.7", "Logging design", "Map security events to a protected destination and identify fields that need redaction.", "OPS-04 OPS-09"],
      ["V1.8", "Data handling design", "Review data flow diagrams for sensitive fields and identify protection at each boundary.", "AST-03 DAT-05"],
      ["V1.9", "Transport design", "Record trust boundaries and the authenticated channels that connect components.", "DAT-04 GOV-10"],
      ["V1.11", "Workflow design", "Document permitted state changes and who can approve sensitive transitions.", "APP-05 ACC-07"],
      ["V1.12", "File handling design", "Separate user content from application code in the storage and execution design.", "OPS-13 APP-05"],
      ["V1.14", "Configuration architecture", "Separate components and deploy with repeatable, hardened builds.", "OPS-11 OPS-13"],
    ]],
    ["V2 Authentication", [
      ["V2.1", "Password security", "Accept long passphrases, check against breached lists and avoid forced complexity rules.", "ACC-06"],
      ["V2.2", "General authenticator security", "Limit failed attempts and offer multi-factor sign-in.", "ACC-05 ACC-09"],
      ["V2.3", "Authenticator enrollment", "Check delivery and replacement records for newly issued authenticators.", "ACC-06 ACC-05"],
      ["V2.4", "Password storage review", "Inspect the credential storage configuration and verify that application logs omit secrets.", "ACC-06 APP-04"],
      ["V2.5", "Credential recovery", "Recover accounts without revealing secrets or weakening sign-in.", "ACC-06"],
      ["V2.6", "Recovery codes", "Verify that used recovery codes are retired and replacements invalidate the old set.", "ACC-05 ACC-06"],
      ["V2.7", "Secondary channel approval", "Confirm each approval is short-lived and tied to the intended sign-in.", "ACC-05 APP-02"],
      ["V2.8", "One time verifiers", "Use one time codes that expire quickly and cannot be reused.", "ACC-05"],
    ]],
    ["V3 Session management", [
      ["V3.2", "Session binding", "Create a new random session token at sign-in.", "APP-02"],
      ["V3.3", "Session termination", "End sessions at sign out, on timeout and after a password change.", "APP-02 ACC-09"],
      ["V3.4", "Cookie based sessions", "Mark session cookies secure and HTTP only with a restrictive same site setting.", "APP-02"],
      ["V3.5", "Token based sessions", "Validate signed tokens on every request and allow them to be revoked.", "APP-02 APP-03"],
    ]],
    ["V4 Access control", [
      ["V4.1", "General access control", "Check permissions on the server for every request, failing closed.", "ACC-07 APP-03"],
      ["V4.2", "Operation level access", "Stop users from reaching records that belong to someone else.", "APP-03"],
      ["V4.3", "Administrative interfaces", "Protect admin screens with multi-factor sign-in and extra checks.", "ACC-04"],
    ]],
    ["V5 Validation, sanitization and encoding", [
      ["V5.1", "Input validation", "Check all input against an allow list of expected types and values.", "APP-01"],
      ["V5.2", "Sanitization and sandboxing", "Clean untrusted content and isolate risky processing.", "APP-01"],
      ["V5.3", "Output encoding and injection", "Encode output for its context and use parameterized queries.", "APP-01"],
      ["V5.5", "Deserialization", "Avoid unsafe deserialization of untrusted data.", "APP-01"],
    ]],
    ["V6 Stored cryptography", [
      ["V6.1", "Data classification", "Identify sensitive data and encrypt it at rest.", "DAT-05 DAT-01"],
      ["V6.2", "Algorithms", "Use current, vetted algorithms and libraries.", "DAT-10"],
      ["V6.3", "Random values", "Generate secrets with a secure random source.", "APP-04 DAT-10"],
      ["V6.4", "Secret management", "Store and rotate secrets in a managed secret store.", "APP-04 DAT-02"],
    ]],
    ["V7 Error handling and logging", [
      ["V7.1", "Log content", "Log security events without credentials or sensitive data.", "OPS-04 DAT-09"],
      ["V7.2", "Log processing", "Record sign-in, access and validation failures.", "OPS-04 OPS-08"],
      ["V7.3", "Log protection", "Protect logs from injection and tampering.", "OPS-09"],
      ["V7.4", "Error handling", "Show generic errors to users and keep details in logs.", "APP-01 OPS-11"],
    ]],
    ["V8 Data protection", [
      ["V8.1", "General data protection", "Protect sensitive data from caching and exposure in shared places.", "DAT-09"],
      ["V8.2", "Client side data protection", "Avoid storing sensitive data in the browser.", "DAT-09 APP-02"],
      ["V8.3", "Sensitive private data", "Minimize, mask and let users delete their personal data.", "DAT-09 PRV-04"],
    ]],
    ["V9 Communication", [
      ["V9.1", "Client communication security", "Use current TLS for every connection with clients.", "DAT-04"],
      ["V9.2", "Server communication security", "Use encrypted, authenticated connections between services.", "DAT-04 APP-03"],
    ]],
    ["V10 Malicious code", [
      ["V10.1", "Code integrity", "Use source analysis to find hidden or malicious code.", "OPS-12"],
      ["V10.2", "Malicious code search", "Check that code does not phone home or carry back doors.", "OPS-12 SUP-04"],
      ["V10.3", "Application integrity", "Sign updates and protect against subdomain and dependency takeover.", "SUP-04"],
    ]],
    ["V11 Business logic", [
      ["V11.1", "Business logic security", "Enforce business steps in order and limit how fast actions can repeat.", "APP-01 APP-03"],
    ]],
    ["V12 Files and resources", [
      ["V12.1", "File upload", "Limit upload size and type and scan uploaded files.", "APP-01 OPS-05"],
      ["V12.4", "File storage", "Store uploads outside the web root with safe permissions.", "DAT-03 OPS-11"],
      ["V12.6", "Server side request protection", "Allow only expected destinations when the server fetches a URL.", "APP-01 OPS-10"],
    ]],
    ["V13 API and web service", [
      ["V13.1", "Generic web service security", "Use the same security for every API and keep secrets out of URLs.", "APP-03"],
      ["V13.2", "RESTful web services", "Validate methods, content types and schemas on every call.", "APP-03 APP-01"],
      ["V13.3", "SOAP message validation", "Check schema validation and message integrity settings for each SOAP endpoint.", "APP-03 APP-01"],
      ["V13.4", "GraphQL", "Limit query depth and cost and check authorization in the business layer.", "APP-03"],
    ]],
    ["V14 Configuration", [
      ["V14.1", "Build and deploy", "Build and deploy through repeatable, automated pipelines.", "OPS-02 OPS-12"],
      ["V14.2", "Dependencies", "Keep components current and remove unused ones.", "SUP-04 OPS-06"],
      ["V14.3", "Unintended disclosure", "Turn off debug output and remove version details.", "OPS-11"],
      ["V14.4", "HTTP security headers", "Send security headers such as content security policy.", "OPS-11 APP-01"],
    ]],
  ],
};
