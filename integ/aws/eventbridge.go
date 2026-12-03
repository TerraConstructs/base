package aws

import (
	"context"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/eventbridge"
	"github.com/aws/aws-sdk-go-v2/service/eventbridge/types"
	"github.com/stretchr/testify/require"

	terratestaws "github.com/gruntwork-io/terratest/modules/aws"
	"github.com/gruntwork-io/terratest/modules/testing"
)

// PutEvents sends custom events to Amazon EventBridge so that they can be matched to rules.
func PutEvents(t testing.TestingT, region string, entries []types.PutEventsRequestEntry) {
	err := PutEventsE(t, region, entries)
	require.NoError(t, err)
}

// PutEventsE sends custom events to Amazon EventBridge so that they can be matched to rules.
func PutEventsE(t testing.TestingT, region string, entries []types.PutEventsRequestEntry) error {
	client, err := NewEventBridgeClientE(t, region)
	if err != nil {
		return err
	}

	out, err := client.PutEvents(context.Background(), &eventbridge.PutEventsInput{
		Entries: entries,
	})
	if err != nil {
		return err
	}
	if out.FailedEntryCount > 0 {
		for _, entry := range out.Entries {
			if entry.ErrorCode != nil {
				return fmt.Errorf("PutEvents failed for %d entries: %s: %s", out.FailedEntryCount, aws.ToString(entry.ErrorCode), aws.ToString(entry.ErrorMessage))
			}
		}
		return fmt.Errorf("PutEvents failed for %d entries", out.FailedEntryCount)
	}
	return nil
}

// NewEventBridgeClient creates an RDS client.
func NewEventBridgeClient(t testing.TestingT, region string) *eventbridge.Client {
	client, err := NewEventBridgeClientE(t, region)
	require.NoError(t, err)
	return client
}

// NewEventBridgeClientE creates an RDS client.
func NewEventBridgeClientE(t testing.TestingT, region string) (*eventbridge.Client, error) {
	sess, err := terratestaws.NewAuthenticatedSession(region)
	if err != nil {
		return nil, err
	}

	return eventbridge.NewFromConfig(*sess), nil
}
