import { App, LocalBackend } from "cdktn";
import { Construct } from "constructs";
import { aws, Duration } from "terraconstructs";

class MyStack extends aws.AwsStack {
  constructor(scope: Construct, id: string, props: aws.AwsStackProps) {
    super(scope, id, props);

    const queue = new aws.notify.Queue(this, "Queue", {
      visibilityTimeout: Duration.seconds(30),
    });
    const fn = new aws.compute.LambdaFunction(this, "Handler", {
      runtime: aws.compute.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: aws.compute.Code.fromInline("exports.handler = async () => {};"),
      environment: { QUEUE_URL: queue.queueUrl },
    });
    queue.grantSendMessages(fn);
  }
}

const app = new App();
const stack = new MyStack(app, "my-stack", {
  environmentName: "dev",
  providerConfig: { region: "us-east-1" },
});
new LocalBackend(stack, { path: "my-stack.tfstate" });
app.synth();
