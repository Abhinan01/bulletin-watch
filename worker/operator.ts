export interface OperatorConfig { OPERATOR_NAME?:string; OPERATOR_EMAIL?:string }
export function operatorDetails(config:OperatorConfig) {
  const name=config.OPERATOR_NAME?.trim();
  const email=config.OPERATOR_EMAIL?.trim();
  if(!name || name.length<2 || name.length>120 || /[<>\r\n]|^(?:example|your name|todo|pilot operator)$/i.test(name) ||
    !email || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) || /@(?:example\.|.*\.invalid$)/i.test(email)) return;
  return {name,email};
}
