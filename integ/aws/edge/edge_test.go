package test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	cftypes "github.com/aws/aws-sdk-go-v2/service/cloudfront/types"
	r53types "github.com/aws/aws-sdk-go-v2/service/route53/types"
	"github.com/aws/aws-sdk-go-v2/service/servicediscovery/types"
	"github.com/stretchr/testify/require"
	"github.com/terraconstructs/base/integ"
	util "github.com/terraconstructs/base/integ/aws"
	"github.com/terraconstructs/go-synth/executors"

	"github.com/gruntwork-io/terratest/modules/random"
	"github.com/gruntwork-io/terratest/modules/terraform"

	// loggers "github.com/gruntwork-io/terratest/modules/logger"
	test_structure "github.com/gruntwork-io/terratest/modules/test-structure"
)

// var terratestLogger = loggers.Default

// Test the multi-zone-acm-pub-cert app
func TestMultiZoneAcmPubCert(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	envVars["DNS_DOMAIN_NAME1"] = "test2.e2e.terraconstructs.dev"
	envVars["DNS_ZONE_ID1"] = "Z08908061QI3ISWIOB5X"
	envVars["DNS_DOMAIN_NAME2"] = "test1.e2e.terraconstructs.dev"
	envVars["DNS_ZONE_ID2"] = "Z08908052RMPRLAUIXH2Z"
	if util.IsEmulator() {
		envVars["DNS_ZONE_ID1"] = util.CreateEmulatorHostedZone(t, "us-east-1", envVars["DNS_DOMAIN_NAME1"])
		envVars["DNS_ZONE_ID2"] = util.CreateEmulatorHostedZone(t, "us-east-1", envVars["DNS_DOMAIN_NAME2"])
	}
	runEdgeIntegrationTest(t, "multi-zone-acm-pub-cert", "us-east-1", envVars, validateMultiZoneAcmPubCert)
}

// Test the url-rewrite-spa app
func TestUrlRewriteSpa(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	runEdgeIntegrationTest(t, "url-rewrite-spa", "us-east-1", envVars, validateURLRewriteFunction)
}

// Secret to sign JWT Tokens for tests
const jwtTestSecret = "terratest-test-secret"

// Test the kvs-jwt-verify app
func TestKvsJwtVerify(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	envVars["SECRET_KEY"] = jwtTestSecret
	runEdgeIntegrationTest(t, "kvs-jwt-verify", "us-east-1", envVars, validateJwtVerifyFunction)
}

// Run the apps/distribution-policies.ts integration test
func TestDistributionPolicies(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	runEdgeIntegrationTest(t, "distribution-policies", "us-east-1", envVars,
		func(t *testing.T, tfWorkingDir string, awsRegion string) {
			// Load the Terraform Options saved by the earlier deploy_terraform stage
			terraformOptions := test_structure.LoadTerraformOptions(t, tfWorkingDir)
			distributionId := util.LoadOutputAttribute(t, terraformOptions, "distribution", "id")
			util.WaitForDistributionDeployed(t, awsRegion, distributionId, 10, 10*time.Second)
		})
}

// Run the apps/distribution-function.ts integration test
// ref: https://github.com/TerraConstructs/base/issues/50
// ref: https://github.com/TerraConstructs/base/issues/99
func TestDistributionFunction(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	runEdgeIntegrationTest(t, "distribution-function", "us-east-1", envVars, validateDistributionFunction)
}

// Test the apps/service-with-http-namespace.ts app
// ref: https://github.com/aws/aws-cdk/blob/v2.233.0/packages/@aws-cdk-testing/framework-integ/test/aws-servicediscovery/test/integ.service-with-http-namespace.lit.ts
func TestServiceWithHttpNamespace(t *testing.T) {
	envVars := executors.EnvMap(os.Environ())
	runEdgeIntegrationTest(t, "service-with-http-namespace", "us-east-1", envVars, validateServiceWithHttpNamespace)
}

// Test the apps/zone-delegation.ts app: a single-account port of upstream
// integ.zone-delegation-iam-stack.ts (CrossAccountZoneDelegationRecord +
// DnsZone.grantDelegation on the cfncompat custom resource provider).
// ref: https://github.com/aws/aws-cdk/blob/v2.233.0/packages/@aws-cdk-testing/framework-integ/test/aws-route53/test/integ.zone-delegation-iam-stack.ts
//
// TODO(follow-up): second apply with a changed TTL (Update path) and the
// remaining lifecycle cases (create failure, update rollback, delete failure).
func TestZoneDelegation(t *testing.T) {
	t.Parallel()
	testApp := "zone-delegation"
	awsRegion := "us-east-1"
	tfWorkingDir := filepath.Join("tf", testApp)

	envVars := executors.EnvMap(os.Environ())
	envVars["AWS_REGION"] = awsRegion
	envVars["ENVIRONMENT_NAME"] = "test"
	envVars["STACK_NAME"] = testApp
	// Public hosted zones need not be delegated from the real parent, a random
	// name under a domain we own keeps repeated / parallel runs apart.
	envVars["PARENT_ZONE_NAME"] = fmt.Sprintf("zd-%s.e2e.terraconstructs.dev", strings.ToLower(random.UniqueId()))

	defer test_structure.RunTestStage(t, "cleanup_terraform", func() {
		terraformOptions := test_structure.LoadTerraformOptions(t, tfWorkingDir)
		logGroupName := terraform.Output(t, terraformOptions, "provider_log_group_name")
		util.UndeployUsingTerraform(t, tfWorkingDir)
		// The provider Lambda has no logs:CreateLogGroup, so late log delivery
		// from the Delete invocation must not resurrect its log group.
		util.AssertLogGroupStaysDeleted(t, awsRegion, logGroupName, 2*time.Minute, 30*time.Second)
	})

	test_structure.RunTestStage(t, "synth_app", func() {
		util.SynthApp(t, testApp, tfWorkingDir, envVars)
	})
	test_structure.RunTestStage(t, "deploy_terraform", func() {
		util.DeployUsingTerraform(t, tfWorkingDir, nil)
	})
	test_structure.RunTestStage(t, "validate", func() {
		validateZoneDelegation(t, tfWorkingDir, awsRegion)
	})
}

// validateZoneDelegation asserts the delegation custom resource UPSERTed an NS
// record for the child zone into the parent zone, pointing at the child zone's
// name servers with the TTL set in apps/zone-delegation.ts (60s).
func validateZoneDelegation(t *testing.T, workingDir string, awsRegion string) {
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)
	parentZoneId := terraform.Output(t, terraformOptions, "parent_zone_id")
	childZoneName := terraform.Output(t, terraformOptions, "child_zone_name")
	childNameServers := terraform.OutputList(t, terraformOptions, "child_name_servers")
	require.NotEmpty(t, childNameServers)

	record := util.GetRoute53RecordSet(t, awsRegion, parentZoneId, childZoneName, r53types.RRTypeNs)
	require.EqualValues(t, 60, aws.ToInt64(record.TTL))
	require.ElementsMatch(t, normalizeNameServers(childNameServers), normalizeNameServers(util.Route53RecordValues(record)))
}

// normalizeNameServers strips trailing dots so Terraform and Route 53 values compare equal.
func normalizeNameServers(nameServers []string) []string {
	out := make([]string, 0, len(nameServers))
	for _, ns := range nameServers {
		out = append(out, strings.ToLower(strings.TrimSuffix(ns, ".")))
	}
	return out
}

func validateMultiZoneAcmPubCert(t *testing.T, workingDir string, awsRegion string) {
	// Load the Terraform Options saved by the earlier deploy_terraform stage
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)
	certificateArn := util.LoadOutputAttribute(t, terraformOptions, "certificate", "arn")
	util.WaitForCertificateIssued(t, certificateArn, awsRegion, 10, 10*time.Second)
}

// validateServiceWithHttpNamespace hand-mirrors every literal from
// apps/service-with-http-namespace.ts: the HttpNamespace name, the two
// Service.createService() calls (description + HTTP health check), and the
// registerNonIpInstance/registerIpInstance custom attributes. It also exercises
// Cloud Map's core client-facing DiscoverInstances API to prove the
// Namespace->Service->Instance discovery flow actually works end-to-end.
func validateServiceWithHttpNamespace(t *testing.T, workingDir string, awsRegion string) {
	// Load the Terraform Options saved by the earlier deploy_terraform stage
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)

	namespaceId := util.LoadOutputAttribute(t, terraformOptions, "namespace", "httpNamespaceId")
	namespaceName := util.LoadOutputAttribute(t, terraformOptions, "namespace", "httpNamespaceName")
	require.Equal(t, "MyHTTPNamespace", namespaceName)

	namespace := util.GetCloudMapNamespace(t, awsRegion, namespaceId)
	require.Equal(t, "MyHTTPNamespace", aws.ToString(namespace.Name))
	require.Equal(t, types.NamespaceTypeHttp, namespace.Type)

	// --- NonIpService / NonIpInstance ---

	nonIpServiceId := util.LoadOutputAttribute(t, terraformOptions, "non_ip_service", "serviceId")
	nonIpServiceName := util.LoadOutputAttribute(t, terraformOptions, "non_ip_service", "serviceName")

	nonIpService := util.GetCloudMapService(t, awsRegion, nonIpServiceId)
	require.Equal(t, nonIpServiceName, aws.ToString(nonIpService.Name))
	require.Equal(t, "service registering non-ip instances", aws.ToString(nonIpService.Description))
	// HTTP namespaces only support API-based discovery.
	require.Equal(t, types.ServiceTypeHttp, nonIpService.Type)
	require.Nil(t, nonIpService.HealthCheckConfig)

	nonIpInstanceId := util.LoadOutputAttribute(t, terraformOptions, "non_ip_instance", "instanceId")
	nonIpInstance := util.GetCloudMapInstance(t, awsRegion, nonIpServiceId, nonIpInstanceId)
	require.Equal(t, "arn:aws:s3:::amzn-s3-demo-bucket", nonIpInstance.Attributes["arn"])

	// --- IpService / IpInstance ---

	ipServiceId := util.LoadOutputAttribute(t, terraformOptions, "ip_service", "serviceId")
	ipServiceName := util.LoadOutputAttribute(t, terraformOptions, "ip_service", "serviceName")

	ipService := util.GetCloudMapService(t, awsRegion, ipServiceId)
	require.Equal(t, ipServiceName, aws.ToString(ipService.Name))
	require.Equal(t, "service registering ip instances", aws.ToString(ipService.Description))
	require.Equal(t, types.ServiceTypeHttp, ipService.Type)
	require.NotNil(t, ipService.HealthCheckConfig)
	require.Equal(t, types.HealthCheckTypeHttp, ipService.HealthCheckConfig.Type)
	require.Equal(t, "/check", aws.ToString(ipService.HealthCheckConfig.ResourcePath))
	require.EqualValues(t, 1, aws.ToInt32(ipService.HealthCheckConfig.FailureThreshold))

	ipInstanceId := util.LoadOutputAttribute(t, terraformOptions, "ip_instance", "instanceId")
	ipInstanceIpv4 := util.LoadOutputAttribute(t, terraformOptions, "ip_instance", "ipv4")
	ipInstancePort := util.LoadOutputAttribute(t, terraformOptions, "ip_instance", "port")
	require.Equal(t, "54.239.25.192", ipInstanceIpv4)
	require.Equal(t, "80", ipInstancePort)

	ipInstance := util.GetCloudMapInstance(t, awsRegion, ipServiceId, ipInstanceId)
	require.Equal(t, "54.239.25.192", ipInstance.Attributes["AWS_INSTANCE_IPV4"])
	require.Equal(t, "80", ipInstance.Attributes["AWS_INSTANCE_PORT"])

	// --- Exercise the actual discovery flow via the Cloud Map client API ---
	// Health checks against a non-existent IP will never turn healthy, so query
	// with HealthStatus=ALL to confirm both instances are discoverable regardless.

	nonIpDiscoveredAttrs := util.WaitForCloudMapInstanceDiscoverable(
		t, awsRegion, namespaceName, nonIpServiceName, nonIpInstanceId, 10, 10*time.Second)
	require.Equal(t, "arn:aws:s3:::amzn-s3-demo-bucket", nonIpDiscoveredAttrs["arn"])

	ipDiscoveredAttrs := util.WaitForCloudMapInstanceDiscoverable(
		t, awsRegion, namespaceName, ipServiceName, ipInstanceId, 10, 10*time.Second)
	require.Equal(t, "54.239.25.192", ipDiscoveredAttrs["AWS_INSTANCE_IPV4"])
	require.Equal(t, "80", ipDiscoveredAttrs["AWS_INSTANCE_PORT"])
}

// validateURLRewriteFunction with testevents
func validateURLRewriteFunction(t *testing.T, workingDir string, _awsRegion string) {
	// Load the Terraform Options saved by the earlier deploy_terraform stage
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)
	functionName := util.LoadOutputAttribute(t, terraformOptions, "url_rewrite_function", "name")
	functionStage := "LIVE"
	for name, testEventPath := range map[string]string{
		"file-name-and-extension": "testevents/url-rewrite-spa/file-name-and-extension.json",
		"file-name-no-extension":  "testevents/url-rewrite-spa/file-name-no-extension.json",
		"no-file-name":            "testevents/url-rewrite-spa/no-file-name.json",
	} {
		t.Run(name, func(st *testing.T) {
			st.Parallel()
			testEvent, err := util.ReadCloudFrontEvent(testEventPath)
			require.NoError(st, err)
			require.NotNil(st, testEvent)
			util.TestCloudFrontFunctionWithCustomValidation(st, functionName, functionStage, *testEvent,
				func(r *util.CloudFrontTestFunctionResult) error {
					if r.Output == nil {
						return fmt.Errorf("got nil Output response")
					}
					// terratestLogger.Logf(t, fmt.Sprintf("Output: %v", r.Output))
					switch testEvent.Request.URI {
					case "/":
						return integ.AssertE(r.Output, []integ.Assertion{
							{
								Path:           "request.uri",
								ExpectedRegexp: strPtr("^/index.html$"),
							}})
					case "/blog", "/blog/index.html":
						return integ.AssertE(r.Output, []integ.Assertion{
							{
								Path:           "request.uri",
								ExpectedRegexp: strPtr("^/blog/index.html$"),
							}})
					default:
						return fmt.Errorf("unexpected input testEvent URI: %s", testEvent.Request.URI)
					}
				})
		})
	}
}

// validateDistributionFunction verifies the aws.edge.Distribution's
// defaultBehavior functionAssociations wiring from apps/distribution-function.ts:
// it waits for the distribution to deploy, then confirms the associated
// viewer-request CloudFront Function actually runs by exercising the
// TestFunction API and asserting the marker header it stamps on the request.
func validateDistributionFunction(t *testing.T, workingDir string, awsRegion string) {
	// Load the Terraform Options saved by the earlier deploy_terraform stage
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)

	distributionId := util.LoadOutputAttribute(t, terraformOptions, "distribution", "id")
	util.WaitForDistributionDeployed(t, awsRegion, distributionId, 10, 10*time.Second)

	functionName := util.LoadOutputAttribute(t, terraformOptions, "function", "name")

	// Assert the deployed distribution config actually carries the
	// viewer-request FunctionAssociation for the function -- this is the
	// direct regression check for #99/#50 (a dropped association would
	// still let the distribution deploy and the TestFunction call below
	// would still succeed, since TestFunction invokes the function by name
	// independent of any distribution).
	dist, err := util.GetDistributionE(t, awsRegion, distributionId)
	require.NoError(t, err)
	functionAssociations := dist.DistributionConfig.DefaultCacheBehavior.FunctionAssociations
	require.NotNil(t, functionAssociations)
	require.EqualValues(t, 1, aws.ToInt32(functionAssociations.Quantity))
	require.Len(t, functionAssociations.Items, 1)
	require.Equal(t, cftypes.EventTypeViewerRequest, functionAssociations.Items[0].EventType)
	functionArn := aws.ToString(functionAssociations.Items[0].FunctionARN)
	require.NotEmpty(t, functionArn)
	require.True(t, strings.HasSuffix(functionArn, functionName),
		"expected FunctionARN %q to end with function name %q", functionArn, functionName)

	functionStage := "LIVE"
	testEvent := &util.CloudFrontFunctionEvent{
		Version: "1.0",
		Context: util.Context{
			DistributionDomainName: "d111111abcdef8.cloudfront.net",
			DistributionID:         distributionId,
			EventType:              "viewer-request",
			RequestID:              "test-request-id",
		},
		Viewer: util.Viewer{
			IP: "1.2.3.4",
		},
		Request: &util.Request{
			Method:      "GET",
			URI:         "/",
			Querystring: util.ValueObject{},
			Headers: util.ValueObject{
				"host": util.ValueEntry{Value: "d111111abcdef8.cloudfront.net"},
			},
		},
	}
	util.TestCloudFrontFunctionWithCustomValidation(t, functionName, functionStage, *testEvent,
		func(r *util.CloudFrontTestFunctionResult) error {
			if r.Output == nil {
				return fmt.Errorf("got nil Output response")
			}
			return integ.AssertE(r.Output, []integ.Assertion{
				{
					Path:           "request.headers.\"x-distribution-function\".value",
					ExpectedRegexp: strPtr("^true$"),
				},
			})
		})
}

// validateJwtVerifyFunction with testevents
func validateJwtVerifyFunction(t *testing.T, workingDir string, _awsRegion string) {
	// Load the Terraform Options saved by the earlier deploy_terraform stage
	terraformOptions := test_structure.LoadTerraformOptions(t, workingDir)
	functionName := util.LoadOutputAttribute(t, terraformOptions, "jwt_verify_function", "name")
	// TODO: don't hardcode Edge Function stage?
	functionStage := "LIVE"
	for _, tc := range []jwtTest{
		{"Missing JWT", "", 401, false},
		{"Invalid JWT", "invalid-jwt", 401, false},
		{"Valid JWT", generateValidJWT(t), 200, true}, // TODO: Flaky?
		{"Expired JWT", generateExpiredJWT(t), 401, false},
	} {
		tc := tc // Capture range variable
		t.Run(tc.name, func(st *testing.T) {
			st.Parallel()
			testEvent, err := util.ReadCloudFrontEvent("testevents/kvs-jwt-verify/missing-jwt.json")
			require.NoError(st, err)
			if tc.jwtValue != "" {
				testEvent.Request.Querystring["jwt"] = util.ValueEntry{Value: tc.jwtValue}
			}
			util.TestCloudFrontFunctionWithCustomValidation(st, functionName, functionStage, *testEvent,
				func(r *util.CloudFrontTestFunctionResult) error {
					if r.Output == nil {
						return fmt.Errorf("got nil Output response")
					}
					if tc.expectOriginalRequest {
						if _, ok := r.Output["request"]; !ok {
							// TODO: Fix flaky test?
							return fmt.Errorf("expected request but did not find it in Function Output")
						}
						return nil
					}

					expectedStatusStr := fmt.Sprintf("%d", int(tc.expectedStatus))
					return integ.AssertE(r.Output, []integ.Assertion{
						{
							Path:           "response.statusCode",
							ExpectedRegexp: &expectedStatusStr,
						},
					})
				})
		})
	}
}

type jwtTest struct {
	name                  string
	jwtValue              string
	expectedStatus        float64
	expectOriginalRequest bool
}

func generateValidJWT(t *testing.T) string {
	jwt, err := GenerateJWT(jwtTestSecret, "test-user", "Test User", 1*time.Hour, 0*time.Second)
	require.NoError(t, err)
	return jwt
}

func generateExpiredJWT(t *testing.T) string {
	jwt, err := GenerateJWT(jwtTestSecret, "test-user", "Test User", 0*time.Second, 0*time.Second)
	require.NoError(t, err)
	return jwt
}

func strPtr(s string) *string {
	return &s
}

// run integration test
func runEdgeIntegrationTest(t *testing.T, testApp, awsRegion string, envVars map[string]string, validate func(t *testing.T, tfWorkingDir string, awsRegion string)) {
	t.Parallel()
	tfWorkingDir := filepath.Join("tf", testApp)
	envVars["AWS_REGION"] = awsRegion
	envVars["ENVIRONMENT_NAME"] = "test"
	envVars["STACK_NAME"] = testApp

	defer test_structure.RunTestStage(t, "cleanup_terraform", func() {
		util.UndeployUsingTerraform(t, tfWorkingDir)
	})

	test_structure.RunTestStage(t, "synth_app", func() {
		util.SynthApp(t, testApp, tfWorkingDir, envVars, "handlers")
	})
	test_structure.RunTestStage(t, "deploy_terraform", func() {
		util.DeployUsingTerraform(t, tfWorkingDir, nil)
	})
	test_structure.RunTestStage(t, "validate", func() {
		validate(t, tfWorkingDir, awsRegion)
	})
}
