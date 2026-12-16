// tcons-only: the cfncompat provider inherits the AWS provider's credential settings
import { App, Fn, Testing, Token } from "cdktn";
import "cdktn/lib/testing/adapters/jest";
import { AwsStack, AwsStackProps } from "../../src/aws/aws-stack";
import { CustomResource } from "../../src/aws/custom-resource";
import { Annotations } from "../assertions";

const ROLE = "arn:aws:iam::111111111111:role/TerraformExecutionRole";

function cfncompatProvider(props: AwsStackProps): {
  stack: AwsStack;
  config: Record<string, any>;
} {
  const app: App = Testing.app();
  const stack = new AwsStack(app, "TestStack", props);
  new CustomResource(stack, "MyCustomResource", {
    serviceToken: "MyServiceToken",
  });
  const synthesized = JSON.parse(Testing.synth(stack));
  return { stack, config: synthesized.provider.cfncompat[0] };
}

describe("cfncompat provider credentials", () => {
  test("inherits a single assumeRole and the profile settings", () => {
    const { config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        assumeRole: [{ roleArn: ROLE, sessionName: "tf", externalId: "ext" }],
        profile: "deploy",
        sharedConfigFiles: ["/etc/aws/config"],
        sharedCredentialsFiles: ["/etc/aws/credentials"],
      },
    });
    expect(config).toEqual({
      region: "us-east-1",
      assume_role: { role_arn: ROLE, session_name: "tf", external_id: "ext" },
      profile: "deploy",
      shared_config_files: ["/etc/aws/config"],
      shared_credentials_files: ["/etc/aws/credentials"],
    });
  });

  test("inherits direct and session credentials", () => {
    const { config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        accessKey: "AKIAEXAMPLE",
        secretKey: "secret",
        token: "session-token",
      },
    });
    expect(config).toEqual({
      region: "us-east-1",
      access_key: "AKIAEXAMPLE",
      secret_key: "secret",
      token: "session-token",
    });
  });

  test.each(["assumeRole", "assumeRoleWithWebIdentity"])(
    "a token-valued %s list is not inherited and warns",
    (name) => {
      const app: App = Testing.app();
      const stack = new AwsStack(app, "TestStack", {
        providerConfig: {
          region: "us-east-1",
          [name]: Token.asList(Fn.jsondecode("[]")) as any,
        },
      });
      new CustomResource(stack, "MyCustomResource", {
        serviceToken: "MyServiceToken",
      });
      const config = JSON.parse(Testing.synth(stack)).provider.cfncompat[0];
      expect(Object.keys(config)).toEqual(["region"]);
      Annotations.fromStack(stack).hasWarnings({
        constructPath: "TestStack",
        message: `providerConfig.${name} cannot be inherited by the cfncompat provider (not a literal list); set cfncompatProviderConfig.${name} explicitly.`,
      });
    },
  );

  test("inherits assumeRoleWithWebIdentity", () => {
    const { config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        assumeRoleWithWebIdentity: [
          { roleArn: ROLE, webIdentityTokenFile: "/var/run/token" },
        ],
      },
    });
    expect(config.assume_role_with_web_identity).toEqual({
      role_arn: ROLE,
      web_identity_token_file: "/var/run/token",
    });
  });

  test("cfncompatProviderConfig keys win over inherited ones", () => {
    const other = "arn:aws:iam::222222222222:role/Other";
    const { config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        assumeRole: [{ roleArn: ROLE }],
        profile: "deploy",
      },
      cfncompatProviderConfig: { assumeRole: { roleArn: other } },
    });
    expect(config.assume_role).toEqual({ role_arn: other });
    expect(config.profile).toEqual("deploy");
  });

  test("no providerConfig keeps the region-only provider", () => {
    const { config } = cfncompatProvider({});
    expect(Object.keys(config)).toEqual(["region"]);
  });

  test("a role chain is not inherited and warns", () => {
    const { stack, config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        assumeRole: [{ roleArn: ROLE }, { roleArn: ROLE }],
      },
    });
    expect(config.assume_role).toBeUndefined();
    Annotations.fromStack(stack).hasWarnings({
      constructPath: "TestStack",
      message:
        "providerConfig.assumeRole cannot be inherited by the cfncompat provider (2 entries); set cfncompatProviderConfig.assumeRole explicitly.",
    });
  });

  test("a role chain does not warn when cfncompatProviderConfig.assumeRole is set", () => {
    const { stack, config } = cfncompatProvider({
      providerConfig: {
        region: "us-east-1",
        assumeRole: [{ roleArn: ROLE }, { roleArn: ROLE }],
      },
      cfncompatProviderConfig: { assumeRole: { roleArn: ROLE } },
    });
    expect(config.assume_role).toEqual({ role_arn: ROLE });
    expect(
      Annotations.fromStack(stack).warnings.filter((w) =>
        String(w.message).includes("cannot be inherited"),
      ),
    ).toEqual([]);
  });
});
