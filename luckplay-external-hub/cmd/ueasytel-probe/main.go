package main

import (
	"context"
	"flag"
	"fmt"
	"os"

	"luckplay-external-hub/internal/otp"
)

func main() {
	send := flag.Bool("send-one-http-test", false, "Send one billable test. HTTP exposes the test number, app key and access key.")
	flag.Parse()
	if os.Getenv("APP_ENV") != "local" || !*send || flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "No SMS sent. Requires APP_ENV=local and explicit -send-one-http-test.")
		os.Exit(2)
	}
	cfg := otp.SMSConfig{BaseURL: os.Getenv("UEASYTEL_API_BASE_URL"), AccessKey: os.Getenv("UEASYTEL_ACCESS_KEY"), AccessSecret: os.Getenv("UEASYTEL_ACCESS_SECRET"), AppKey: os.Getenv("UEASYTEL_APP_KEY"), SourceAddress: os.Getenv("UEASYTEL_SENDER_ID")}
	if err := otp.SendLocalProbe(context.Background(), cfg, os.Getenv("UEASYTEL_TEST_PHONE")); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("SMS submission accepted; delivery unconfirmed.")
}
