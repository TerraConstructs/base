import { dataAwsIamPolicyDocument, sfnStateMachine } from "@cdktn/provider-aws";
import { Testing } from "cdktn";
import { innerJson, render } from "./private/render-util";
import { compute, storage, AwsStack } from "../../../src/aws";
import "cdktn/lib/testing/adapters/jest";
import { CsvHeaders } from "../../../src/aws/compute/states/distributed-map/item-reader";
import { Annotations, Template } from "../../assertions";

describe("Distributed Map State", () => {
  test("DistributedMap isDistributedMap", () => {
    // GIVEN
    const app = Testing.app();
    const stack = new AwsStack(app);

    //WHEN
    const map = new compute.DistributedMap(stack, "Map State", {
      maxConcurrency: 1,
      itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      itemSelector: {
        foo: "foo",
        bar: compute.JsonPath.stringAt("$.bar"),
      },
    });

    // THEN
    expect(() => {
      compute.DistributedMap.isDistributedMap(map);
    }).toBeTruthy();
  });

  describe("State Machine With Distributed Map State", () => {
    let stack: AwsStack;
    beforeEach(() => {
      // GIVEN
      const app = Testing.app();
      stack = new AwsStack(app);
    });

    test("simple", () => {
      // WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("with ResultPath", () => {
      // WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
        resultPath: compute.JsonPath.DISCARD,
      });
      map.itemProcessor(
        new compute.Pass(stack, "Pass State", {
          resultPath: compute.JsonPath.DISCARD,
        }),
      );

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                  ResultPath: null,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
            ResultPath: null,
          },
        },
      });
    });

    test("and ResultSelector", () => {
      // WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        resultSelector: {
          buz: "buz",
          baz: compute.JsonPath.stringAt("$.baz"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
            ResultSelector: {
              buz: "buz",
              "baz.$": "$.baz",
            },
          },
        },
      });
    });

    test("and S3ObjectsItemReader", () => {
      // GIVEN
      const readerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3ObjectsItemReader({
          bucket: readerBucket,
          prefix: "test",
          maxItems: 10,
        }),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:listObjectsV2",
              ReaderConfig: {
                MaxItems: 10,
              },
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Prefix: "test",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and S3JsonItemReader", () => {
      // GIVEN
      const readerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3JsonItemReader({
          bucket: readerBucket,
          key: "test.json",
        }),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "JSON",
              },
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "test.json",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and First Row S3CsvItemReader", () => {
      // GIVEN
      const readerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket: readerBucket,
          key: "test.csv",
          csvHeaders: CsvHeaders.useFirstRow(),
        }),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "CSV",
                CSVHeaderLocation: "FIRST_ROW",
              },
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "test.csv",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and Given S3CsvItemReader", () => {
      // GIVEN
      const readerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket: readerBucket,
          key: "test.json",
          csvHeaders: CsvHeaders.use(["header1", "header2"]),
        }),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "CSV",
                CSVHeaderLocation: "GIVEN",
                CSVHeaders: ["header1", "header2"],
              },
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "test.json",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and S3ManifestItemReader", () => {
      // GIVEN
      const readerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3ManifestItemReader({
          bucket: readerBucket,
          key: "manifest.json",
        }),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "MANIFEST",
              },
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "manifest.json",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test(", ItemReader and BucketNamePath", () => {
      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        itemReader: new compute.S3ManifestItemReader({
          bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
          bucketNameScope: stack,
          key: compute.JsonPath.stringAt("$.key"),
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "MANIFEST",
              },
              Parameters: {
                "Bucket.$": "$.bucketName",
                "Key.$": "$.key",
              },
            },
          },
        },
      });
    });

    test("and ResultWriter", () => {
      // GIVEN
      const writerBucket = new storage.Bucket(stack, "TestBucket");

      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
        resultWriter: new compute.ResultWriter({
          bucket: writerBucket,
          prefix: "test",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            ResultWriter: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:putObject",
              Parameters: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Prefix: "test",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("Path Properties", () => {
      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        mapExecutionType: compute.StateMachineType.EXPRESS,
        toleratedFailurePercentagePath: compute.JsonPath.stringAt(
          "$.toleratedFailurePercentage",
        ),
        toleratedFailureCountPath: compute.JsonPath.stringAt(
          "$.toleratedFailureCount",
        ),
        itemBatcher: new compute.ItemBatcher({
          maxItemsPerBatchPath: compute.JsonPath.stringAt("$.maxItemsPerBatch"),
          maxInputBytesPerBatchPath: compute.JsonPath.stringAt(
            "$.maxInputBytesPerBatch",
          ),
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.EXPRESS,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            ToleratedFailurePercentagePath: "$.toleratedFailurePercentage",
            ToleratedFailureCountPath: "$.toleratedFailureCount",
            ItemBatcher: {
              MaxItemsPerBatchPath: "$.maxItemsPerBatch",
              MaxInputBytesPerBatchPath: "$.maxInputBytesPerBatch",
            },
          },
        },
      });
    });

    test("Number Properties", () => {
      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        mapExecutionType: compute.StateMachineType.EXPRESS,
        toleratedFailurePercentage: 100,
        toleratedFailureCount: 101,
        label: "testLabel",
        itemBatcher: new compute.ItemBatcher({
          maxItemsPerBatch: 10,
          maxInputBytesPerBatch: 11,
          batchInput: {
            Test: "test",
          },
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.EXPRESS,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            ToleratedFailurePercentage: 100,
            ToleratedFailureCount: 101,
            Label: "testLabel",
            ItemBatcher: {
              BatchInput: {
                Test: "test",
              },
              MaxItemsPerBatch: 10,
              MaxInputBytesPerBatch: 11,
            },
          },
        },
      });
    });

    test("does not throw while accessing bucket of itemReader which was initialised with bucket", () => {
      const bucket = new storage.Bucket(stack, "TestBucket");
      const itemReader = new compute.S3JsonItemReader({
        bucket,
        key: "test.json",
      });

      expect(itemReader.bucket).toStrictEqual(bucket);
    });

    test("should use default mapExecutionType and ignore itemProcessor executionType", () => {
      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {});
      map.itemProcessor(new compute.Pass(stack, "Pass State"), {
        mode: compute.ProcessorMode.DISTRIBUTED,
        executionType: compute.ProcessorType.EXPRESS,
      });

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
          },
        },
      });

      Annotations.fromStack(stack).hasWarnings({
        constructPath: "Default/Map State",
        message:
          /Property 'ProcessorConfig.executionType' is ignored, use the 'mapExecutionType' in the 'DistributedMap' class instead./,
      });
      // Annotations.fromStack(stack).hasWarning(
      //   "/Default/Map State",
      //   Match.stringLikeRegexp(
      //     "Property 'ProcessorConfig.executionType' is ignored, use the 'mapExecutionType' in the 'DistributedMap' class instead.",
      //   ),
      // );
    });

    test("should use configured mapExecutionType and ignore itemProcessor executionType", () => {
      //WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        mapExecutionType: compute.StateMachineType.EXPRESS,
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"), {
        mode: compute.ProcessorMode.DISTRIBUTED,
        executionType: compute.ProcessorType.STANDARD,
      });

      //THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.EXPRESS,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
          },
        },
      });

      Annotations.fromStack(stack).hasWarnings({
        constructPath: "Default/Map State",
        message:
          /Property 'ProcessorConfig.executionType' is ignored, use the 'mapExecutionType' in the 'DistributedMap' class instead./,
      });
      // Annotations.fromStack(stack).hasWarning(
      //   "/Default/Map State",
      //   Match.stringLikeRegexp(
      //     "Property 'ProcessorConfig.executionType' is ignored, use the 'mapExecutionType' in the 'DistributedMap' class instead.",
      //   ),
      // );
    });

    test("should throw if itemReader contains neither bucket nor bucketNamePath", () => {
      // TODO: Improve this error message?
      expect(
        () =>
          new compute.DistributedMap(stack, "Map State", {
            itemReader: new compute.S3JsonItemReader({
              key: "test.json",
            }),
          }),
      ).toThrow(/Cannot determine partition/);
    });

    test("and jsonata item selector", () => {
      // WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        jsonataItemSelector: '{% {"foo": "foo", "bar": $states.input.bar} %}',
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: '{% {"foo": "foo", "bar": $states.input.bar} %}',
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and Object Reader in JSONATA", () => {
      // GIVEN
      const writerBucket = new storage.Bucket(stack, "TestBucket");

      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "Map State", {
        itemReader: new compute.S3ObjectsItemReader({
          bucket: writerBucket,
          prefix: "my-prefix",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map, compute.QueryLanguage.JSONATA)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Arguments: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Prefix: "my-prefix",
              },
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:listObjectsV2",
            },
          },
        },
      });
    });

    test("and ResultWriter in JSONATA", () => {
      // GIVEN
      const writerBucket = new storage.Bucket(stack, "TestBucket");

      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket: writerBucket,
          key: "CSV_KEY",
          csvHeaders: compute.CsvHeaders.useFirstRow(),
        }),
        resultWriter: new compute.ResultWriter({
          bucket: writerBucket,
          prefix: "test",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map, compute.QueryLanguage.JSONATA)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Arguments: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "CSV_KEY",
              },
              ReaderConfig: {
                CSVHeaderLocation: "FIRST_ROW",
                InputType: "CSV",
              },
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
            },
            ResultWriter: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:putObject",
              Arguments: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Prefix: "test",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("with JSONata", () => {
      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "Map State", {
        maxConcurrency: 1,
        items: compute.ProvideItems.jsonata("{% $inputForMap %}"),
        itemSelector: {
          foo: "foo",
          bar: "{% $bar %}",
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            QueryLanguage: "JSONata",
            End: true,
            Items: "{% $inputForMap %}",
            ItemSelector: {
              foo: "foo",
              bar: "{% $bar %}",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("throw if using JSONPath with JSONata state machine", () => {
      expect(() => {
        // GIVEN
        const writerBucket = new storage.Bucket(stack, "TestBucket");

        // WHEN
        const map = new compute.DistributedMap(stack, "Map State", {
          resultWriter: new compute.ResultWriter({
            bucket: writerBucket,
            prefix: "test",
          }),
          queryLanguage: compute.QueryLanguage.JSON_PATH,
        });
        map.itemProcessor(new compute.Pass(stack, "Pass State"));

        new compute.StateMachine(stack, "StateMachine", {
          definitionBody: compute.DefinitionBody.fromChainable(map),
          queryLanguage: compute.QueryLanguage.JSONATA,
        });
      }).toThrow(
        /'queryLanguage' can not be 'JSONPath' if set to 'JSONata' for whole state machine/,
      );
    });

    test("State Machine JSONPath With Distributed Map State and ItemReader, ResultWriter in JSONATA", () => {
      // GIVEN
      const writerBucket = new storage.Bucket(stack, "TestBucket");

      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "DistributedMap", {
        queryLanguage: compute.QueryLanguage.JSONATA,
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket: writerBucket,
          key: "CSV_KEY",
          csvHeaders: compute.CsvHeaders.useFirstRow(),
        }),
        resultWriter: new compute.ResultWriter({
          bucket: writerBucket,
          prefix: "test",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass"));

      new compute.StateMachine(stack, "StateMachine", {
        definitionBody: compute.DefinitionBody.fromChainable(map),
      });

      // THEN
      stack.prepareStack();
      const definition = innerJson(
        Testing.synth(stack),
        sfnStateMachine.SfnStateMachine,
        { id: "StateMachine_2E01A3A5", field: "definition" },
      );
      expect(definition).toStrictEqual({
        StartAt: "DistributedMap",
        States: {
          DistributedMap: {
            Type: "Map",
            QueryLanguage: "JSONata",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "DISTRIBUTED",
                ExecutionType: "STANDARD",
              },
              StartAt: "Pass",
              States: { Pass: { Type: "Pass", End: true } },
            },
            MaxConcurrency: 1,
            ItemReader: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:getObject",
              ReaderConfig: {
                InputType: "CSV",
                CSVHeaderLocation: "FIRST_ROW",
              },
              Arguments: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Key: "CSV_KEY",
              },
            },
            ResultWriter: {
              Resource:
                "arn:${data.aws_partition.Partitition.partition}:states:::s3:putObject",
              Arguments: {
                Bucket: "${aws_s3_bucket.TestBucket_560B80BC.bucket}",
                Prefix: "test",
              },
            },
          },
        },
      });
    });
  });

  test("synth is successful", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));
      return map;
    });

    // synth with validations
    Testing.synth(stack, true);
  });

  test("fails in synthesis if itemsPath and itemReader", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        itemReader: new compute.S3JsonItemReader({
          bucket: new storage.Bucket(s, "TestBucket"),
          key: "test.json",
        }),
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Provide either `itemsPath` or `itemReader`, but not both/,
    );
  });

  test("fails in synthesis if itemReader contains both bucket and bucketNamePath", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        itemReader: new compute.S3JsonItemReader({
          bucket: new storage.Bucket(s, "TestBucket"),
          bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
          key: "test.json",
        }),
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Provide either `bucket` or `bucketNamePath` and `bucketNameScope`, but not both/,
    );
  });

  // // This is now thrown when S3JsonItemReader is created instead of synth time
  // test("fails in synthesis if itemReader contains neither bucket nor bucketNamePath", () => {
  //   const stack = createStackWithMap((s) => {
  //     const map = new compute.DistributedMap(s, "Map State", {
  //       itemReader: new compute.S3JsonItemReader({
  //         key: "test.json",
  //       }),
  //     });

  //     return map;
  //   });

  //   expect(() => Testing.synth(stack, true)).toThrow(
  //     /Provide either `bucket` or `bucketNamePath`/,
  //   );
  // });

  test("fails in synthesis if ItemProcessor is in INLINE mode", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"), {
        mode: compute.ProcessorMode.INLINE,
      });
      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Processing mode cannot be `INLINE` for a Distributed Map/,
    );
  });

  test("fails in synthesis if label is too long", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        label: "a".repeat(45),
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /label must be 40 characters or less/,
    );
  });

  test("fails in synthesis if label has special characters", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        label: "this is invalid?",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /label cannot contain any whitespace or special characters/,
    );
  });

  test("does not fail in synthesis if label has `s`", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.DistributedMap(s, "Map State", {
        label: "s",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });

      return map;
    });

    Testing.synth(stack, true);
  });

  describe("ResultWriterV2", () => {
    const PARTITION = "${data.aws_partition.Partitition.partition}";
    const BUCKET_NAME = "${aws_s3_bucket.TestBucket_560B80BC.bucket}";
    const { JSON: OUTPUT_JSON, JSONL: OUTPUT_JSONL } = compute.OutputType;
    const { NONE, FLATTEN, COMPACT } = compute.Transformation;
    const formats = [OUTPUT_JSON, OUTPUT_JSONL].flatMap((outputType) =>
      [NONE, FLATTEN, COMPACT].map(
        (transformation) => [outputType, transformation] as const,
      ),
    );

    let stack: AwsStack;
    beforeEach(() => {
      stack = new AwsStack(Testing.app());
    });

    /** Map over `$.inputForMap` that writes with the given writers */
    function mapWith(props: compute.DistributedMapProps) {
      const map = new compute.DistributedMap(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
        ...props,
      });
      return map.itemProcessor(new compute.Pass(stack, "Pass State"));
    }

    /** Definition of `mapWith()` with the given ResultWriter */
    function definitionWith(resultWriter: any) {
      return {
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            ResultWriter: resultWriter,
            MaxConcurrency: 1,
          },
        },
      };
    }

    /** Definition of the synthesized state machine, with resource references replaced */
    function synthDefinition() {
      stack.prepareStack();
      const definition = innerJson(
        Testing.synth(stack),
        sfnStateMachine.SfnStateMachine,
        { id: "StateMachine_2E01A3A5", field: "definition" },
      );
      return JSON.parse(
        JSON.stringify(definition)
          .split(PARTITION)
          .join("<partition>")
          .split("${aws_s3_bucket.Bucket_83908E77.bucket}")
          .join("<bucket>"),
      );
    }

    test.each(formats)(
      "containing only WriterConfig, OutputType %s and Transformation %s",
      (outputType, transformation) => {
        // WHEN
        const map = mapWith({
          resultWriterV2: new compute.ResultWriterV2({
            writerConfig: new compute.WriterConfig({
              outputType,
              transformation,
            }),
          }),
        });

        // THEN
        expect(render(stack, map)).toStrictEqual(
          definitionWith({
            WriterConfig: {
              OutputType: outputType,
              Transformation: transformation,
            },
          }),
        );
        expect(Annotations.fromStack(stack).warnings).toHaveLength(0);
      },
    );

    test.each(formats)(
      "having Resource, Parameters and WriterConfig, OutputType %s and Transformation %s",
      (outputType, transformation) => {
        // WHEN
        const map = mapWith({
          resultWriterV2: new compute.ResultWriterV2({
            bucket: new storage.Bucket(stack, "TestBucket"),
            prefix: "test",
            writerConfig: new compute.WriterConfig({
              outputType,
              transformation,
            }),
          }),
        });

        // THEN
        expect(render(stack, map)).toStrictEqual(
          definitionWith({
            Resource: `arn:${PARTITION}:states:::s3:putObject`,
            Parameters: {
              Bucket: BUCKET_NAME,
              Prefix: "test",
            },
            WriterConfig: {
              OutputType: outputType,
              Transformation: transformation,
            },
          }),
        );
      },
    );

    test("containing only Resource and Parameters details", () => {
      // WHEN
      const map = mapWith({
        resultWriterV2: new compute.ResultWriterV2({
          bucket: new storage.Bucket(stack, "TestBucket"),
          prefix: "test",
        }),
      });

      // THEN
      expect(render(stack, map)).toStrictEqual(
        definitionWith({
          Resource: `arn:${PARTITION}:states:::s3:putObject`,
          Parameters: {
            Bucket: BUCKET_NAME,
            Prefix: "test",
          },
        }),
      );
    });

    test("in JSONATA", () => {
      // GIVEN
      const writerBucket = new storage.Bucket(stack, "TestBucket");

      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "Map State", {
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket: writerBucket,
          key: "CSV_KEY",
          csvHeaders: compute.CsvHeaders.useFirstRow(),
        }),
        resultWriter: new compute.ResultWriter({
          bucket: writerBucket,
          prefix: "test",
        }),
        resultWriterV2: new compute.ResultWriterV2({
          bucket: writerBucket,
          prefix: "test",
          writerConfig: new compute.WriterConfig({
            outputType: OUTPUT_JSONL,
            transformation: FLATTEN,
          }),
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map, compute.QueryLanguage.JSONATA)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: compute.ProcessorMode.DISTRIBUTED,
                ExecutionType: compute.StateMachineType.STANDARD,
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemReader: {
              Arguments: {
                Bucket: BUCKET_NAME,
                Key: "CSV_KEY",
              },
              ReaderConfig: {
                CSVHeaderLocation: "FIRST_ROW",
                InputType: "CSV",
              },
              Resource: `arn:${PARTITION}:states:::s3:getObject`,
            },
            ResultWriter: {
              Resource: `arn:${PARTITION}:states:::s3:putObject`,
              Arguments: {
                Bucket: BUCKET_NAME,
                Prefix: "test",
              },
              WriterConfig: {
                OutputType: "JSONL",
                Transformation: "FLATTEN",
              },
            },
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("should use resultWriterV2 if both resultWriter and resultWriterV2 are provided", () => {
      // WHEN
      const map = mapWith({
        resultWriter: new compute.ResultWriter({
          bucket: new storage.Bucket(stack, "TestBucket"),
        }),
        resultWriterV2: new compute.ResultWriterV2({
          writerConfig: new compute.WriterConfig({
            outputType: OUTPUT_JSON,
            transformation: COMPACT,
          }),
        }),
      });
      new compute.StateMachine(stack, "StateMachine", {
        definitionBody: compute.DefinitionBody.fromChainable(map),
      });

      // THEN
      expect(synthDefinition()).toStrictEqual(
        definitionWith({
          WriterConfig: {
            OutputType: "JSON",
            Transformation: "COMPACT",
          },
        }),
      );
      expect(Testing.synth(stack)).not.toContain("s3:PutObject");
    });

    test("adds warning if ResultWriter does not have either S3 details or WriterConfig", () => {
      // WHEN
      const map = mapWith({
        resultWriterV2: new compute.ResultWriterV2({}),
      });

      // THEN
      expect(render(stack, map)).toStrictEqual(definitionWith({}));
      Annotations.fromStack(stack).hasWarnings({
        constructPath: "Default/Map State",
        message:
          /ResultWriter should specify at least the WriterConfig or the Bucket and Prefix/,
      });
    });

    test("and bucketNamePath", () => {
      // WHEN
      const map = mapWith({
        resultWriterV2: new compute.ResultWriterV2({
          bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
          bucketNameScope: stack,
          prefix: "test",
        }),
      });

      // THEN
      expect(render(stack, map)).toStrictEqual(
        definitionWith({
          Resource: `arn:${PARTITION}:states:::s3:putObject`,
          Parameters: {
            "Bucket.$": "$.bucketName",
            Prefix: "test",
          },
        }),
      );
    });

    test.each([
      [
        "bucketNamePath",
        () => ({
          bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
          bucketNameScope: stack,
        }),
        "*",
      ],
      [
        "bucket",
        () => ({ bucket: new storage.Bucket(stack, "TestBucket") }),
        `arn:${PARTITION}:s3:::${BUCKET_NAME}/*`,
      ],
    ])("and %s generate correct IAM Policy", (_, target, resource) => {
      // WHEN
      const map = new compute.DistributedMap(stack, "Map State", {
        resultWriterV2: new compute.ResultWriterV2({
          ...target(),
          prefix: "test",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));
      new compute.StateMachine(stack, "StateMachine", {
        definitionBody: compute.DefinitionBody.fromChainable(map),
      });

      // THEN
      Template.synth(stack).toHaveDataSourceWithProperties(
        dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
        {
          statement: [
            {
              actions: [
                "s3:PutObject",
                "s3:GetObject",
                "s3:ListMultipartUploadParts",
                "s3:AbortMultipartUpload",
              ],
              effect: "Allow",
              resources: [resource],
            },
          ],
        },
      );
    });

    test("throw if using JSONPath with JSONata state machine", () => {
      const map = mapWith({
        resultWriterV2: new compute.ResultWriterV2({
          bucket: new storage.Bucket(stack, "TestBucket"),
          prefix: "test",
        }),
        queryLanguage: compute.QueryLanguage.JSON_PATH,
      });

      expect(
        () =>
          new compute.StateMachine(stack, "StateMachine", {
            definitionBody: compute.DefinitionBody.fromChainable(map),
            queryLanguage: compute.QueryLanguage.JSONATA,
          }),
      ).toThrow(
        /'queryLanguage' can not be 'JSONPath' if set to 'JSONata' for whole state machine/,
      );
    });

    test("State Machine JSONPath With Distributed Map State and ItemReader, ResultWriterV2 in JSONATA", () => {
      // GIVEN
      const bucket = new storage.Bucket(stack, "Bucket");

      // WHEN
      const map = compute.DistributedMap.jsonata(stack, "DistributedMap", {
        queryLanguage: compute.QueryLanguage.JSONATA,
        maxConcurrency: 1,
        itemReader: new compute.S3CsvItemReader({
          bucket,
          key: "CSV_KEY",
          csvHeaders: compute.CsvHeaders.useFirstRow(),
        }),
        resultWriterV2: new compute.ResultWriterV2({
          bucket,
          prefix: "test",
        }),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass"));
      new compute.StateMachine(stack, "StateMachine", {
        definitionBody: compute.DefinitionBody.fromChainable(map),
      });

      // THEN
      expect(synthDefinition()).toStrictEqual(
        JSON.parse(
          String.raw`{"StartAt":"DistributedMap","States":{"DistributedMap":{"Type":"Map","QueryLanguage":"JSONata","End":true,"ItemProcessor":{"ProcessorConfig":{"Mode":"DISTRIBUTED","ExecutionType":"STANDARD"},"StartAt":"Pass","States":{"Pass":{"Type":"Pass","End":true}}},"MaxConcurrency":1,"ItemReader":{"Resource":"arn:<partition>:states:::s3:getObject","ReaderConfig":{"InputType":"CSV","CSVHeaderLocation":"FIRST_ROW"},"Arguments":{"Bucket":"<bucket>","Key":"CSV_KEY"}},"ResultWriter":{"Resource":"arn:<partition>:states:::s3:putObject","Arguments":{"Bucket":"<bucket>","Prefix":"test"}}}}}`,
        ),
      );
    });

    test("fails in synthesis if resultWriter contains both bucket and bucketNamePath", () => {
      const invalid = createStackWithMap(
        (s) =>
          new compute.DistributedMap(s, "Map State", {
            resultWriterV2: new compute.ResultWriterV2({
              bucket: new storage.Bucket(s, "TestBucket"),
              bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
            }),
          }),
      );

      expect(() => Testing.synth(invalid, true)).toThrow(
        /Provide either `bucket` or `bucketNamePath`, but not both/,
      );
    });

    test("throws if bucketNamePath is provided without bucketNameScope", () => {
      expect(
        () =>
          new compute.ResultWriterV2({
            bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
          }),
      ).toThrow(
        /Cannot determine partition, provide `bucketNameScope` with `bucketNamePath`/,
      );
    });

    // The expected definitions below are the ones aws-cdk-lib v2.263.0 renders
    // for the same program, taken from its integration test snapshots.
    describe("renders the same definition as aws-cdk-lib", () => {
      let bucket: storage.Bucket;
      beforeEach(() => {
        bucket = new storage.Bucket(stack, "Bucket");
      });

      // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.distributed-map-with-result-writer-v2.ts
      test("bucket and prefix in JSONPath", () => {
        // WHEN
        const map = new compute.DistributedMap(stack, "DistributedMap", {
          itemReader: new compute.S3CsvItemReader({
            bucket,
            key: "my-key.csv",
            csvHeaders: compute.CsvHeaders.useFirstRow(),
          }),
          resultWriterV2: new compute.ResultWriterV2({
            bucket,
            prefix: "my-prefix",
          }),
        });
        map.itemProcessor(new compute.Pass(stack, "Pass"));
        new compute.StateMachine(stack, "StateMachine", {
          definitionBody: compute.DefinitionBody.fromChainable(map),
        });

        // THEN
        expect(synthDefinition()).toStrictEqual(
          JSON.parse(
            String.raw`{"StartAt":"DistributedMap","States":{"DistributedMap":{"Type":"Map","End":true,"ItemProcessor":{"ProcessorConfig":{"Mode":"DISTRIBUTED","ExecutionType":"STANDARD"},"StartAt":"Pass","States":{"Pass":{"Type":"Pass","End":true}}},"ItemReader":{"Resource":"arn:<partition>:states:::s3:getObject","ReaderConfig":{"InputType":"CSV","CSVHeaderLocation":"FIRST_ROW"},"Parameters":{"Bucket":"<bucket>","Key":"my-key.csv"}},"ResultWriter":{"Resource":"arn:<partition>:states:::s3:putObject","Parameters":{"Bucket":"<bucket>","Prefix":"my-prefix"}}}}}`,
          ),
        );
      });

      // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.distribution-map-with-result-writer-v2-jsonata.ts
      test("bucket and prefix in JSONata", () => {
        // WHEN
        const map = compute.DistributedMap.jsonata(stack, "DistributedMap", {
          itemReader: new compute.S3CsvItemReader({
            bucket,
            key: "my-key.csv",
            csvHeaders: compute.CsvHeaders.useFirstRow(),
          }),
          resultWriterV2: new compute.ResultWriterV2({
            bucket,
            prefix: "my-prefix",
          }),
        });
        map.itemProcessor(compute.Pass.jsonata(stack, "Pass"), {
          mode: compute.ProcessorMode.DISTRIBUTED,
          executionType: compute.ProcessorType.STANDARD,
        });
        new compute.StateMachine(stack, "StateMachine", {
          definitionBody: compute.DefinitionBody.fromChainable(map),
          queryLanguage: compute.QueryLanguage.JSONATA,
        });

        // THEN
        expect(synthDefinition()).toStrictEqual(
          JSON.parse(
            String.raw`{"StartAt":"DistributedMap","States":{"DistributedMap":{"Type":"Map","End":true,"ItemProcessor":{"ProcessorConfig":{"Mode":"DISTRIBUTED","ExecutionType":"STANDARD"},"StartAt":"Pass","States":{"Pass":{"Type":"Pass","QueryLanguage":"JSONata","End":true}}},"ItemReader":{"Resource":"arn:<partition>:states:::s3:getObject","ReaderConfig":{"InputType":"CSV","CSVHeaderLocation":"FIRST_ROW"},"Arguments":{"Bucket":"<bucket>","Key":"my-key.csv"}},"ResultWriter":{"Resource":"arn:<partition>:states:::s3:putObject","Arguments":{"Bucket":"<bucket>","Prefix":"my-prefix"}}}},"QueryLanguage":"JSONata"}`,
          ),
        );
      });

      // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.distribution-map-result-writer-bucket-jsonpath.ts
      test("bucketNamePath in JSONPath", () => {
        // WHEN
        const map = new compute.DistributedMap(stack, "DistributedMap", {
          itemReader: new compute.S3CsvItemReader({
            bucket,
            key: "my-key.csv",
          }),
          resultWriterV2: new compute.ResultWriterV2({
            bucketNamePath: compute.JsonPath.stringAt("$.bucketName"),
            bucketNameScope: stack,
            prefix: "my-prefix",
          }),
        });
        map.itemProcessor(new compute.Pass(stack, "Pass"));
        new compute.StateMachine(stack, "StateMachine", {
          definitionBody: compute.DefinitionBody.fromChainable(map),
        });

        // THEN
        expect(synthDefinition()).toStrictEqual(
          JSON.parse(
            String.raw`{"StartAt":"DistributedMap","States":{"DistributedMap":{"Type":"Map","End":true,"ItemProcessor":{"ProcessorConfig":{"Mode":"DISTRIBUTED","ExecutionType":"STANDARD"},"StartAt":"Pass","States":{"Pass":{"Type":"Pass","End":true}}},"ItemReader":{"Resource":"arn:<partition>:states:::s3:getObject","ReaderConfig":{"InputType":"CSV","CSVHeaderLocation":"FIRST_ROW"},"Parameters":{"Bucket":"<bucket>","Key":"my-key.csv"}},"ResultWriter":{"Resource":"arn:<partition>:states:::s3:putObject","Parameters":{"Bucket.$":"$.bucketName","Prefix":"my-prefix"}}}}}`,
          ),
        );
      });

      // S3JsonLItemReader is not available here, so the map has no ItemReader.
      // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.distributed-map-with-result-writer-v2-having-writer-config.ts
      test("WriterConfig in JSONata", () => {
        // WHEN
        const map = compute.DistributedMap.jsonata(stack, "DistributedMap", {
          resultWriterV2: new compute.ResultWriterV2({
            writerConfig: {
              outputType: OUTPUT_JSONL,
              transformation: COMPACT,
            },
          }),
        });
        map.itemProcessor(compute.Pass.jsonata(stack, "Pass"));
        new compute.StateMachine(stack, "StateMachine", {
          definitionBody: compute.DefinitionBody.fromChainable(map),
          queryLanguage: compute.QueryLanguage.JSONATA,
        });

        // THEN
        expect(synthDefinition()).toStrictEqual(
          JSON.parse(
            String.raw`{"StartAt":"DistributedMap","States":{"DistributedMap":{"Type":"Map","End":true,"ItemProcessor":{"ProcessorConfig":{"Mode":"DISTRIBUTED","ExecutionType":"STANDARD"},"StartAt":"Pass","States":{"Pass":{"Type":"Pass","QueryLanguage":"JSONata","End":true}}},"ResultWriter":{"WriterConfig":{"OutputType":"JSONL","Transformation":"COMPACT"}}}},"QueryLanguage":"JSONata"}`,
          ),
        );
      });
    });
  });
});

// function render(sm: compute.IChainable) {
//   return new AwsStack().resolve(
//     new compute.StateGraph(sm.startState, "Test Graph").toGraphJson(),
//   );
// }

function createStackWithMap(
  mapFactory: (stack: AwsStack) => compute.DistributedMap,
) {
  const app = Testing.app();
  const stack = new AwsStack(app);
  const map = mapFactory(stack);
  new compute.StateGraph(map, "Test Graph");
  return stack;
}
