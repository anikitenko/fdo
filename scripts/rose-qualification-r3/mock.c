// Native fixture for the isolated FDO CLI path. No network or account implementation.
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <unistd.h>
#define REQUIRE(x) do { if (!(x)) return __LINE__; } while(0)
int main(int argc, char **argv) {
    REQUIRE(argc >= 2);
    if (!strcmp(argv[1], "--version")) return puts("codex-cli 0.180.0") < 0;
    if (!strcmp(argv[1], "login") && argc==3 && !strcmp(argv[2],"status"))
        return puts("Logged in (mock)") < 0;
    if (!strcmp(argv[1],"app-server")) {
        char line[4096];
        REQUIRE(fgets(line,sizeof line,stdin) && strstr(line,"initialize"));
        puts("{\"id\":1,\"result\":{}}"); fflush(stdout);
        REQUIRE(fgets(line,sizeof line,stdin) && strstr(line,"initialized"));
        REQUIRE(fgets(line,sizeof line,stdin) && strstr(line,"model/list"));
#ifdef UNAVAILABLE
        puts("{\"id\":2,\"result\":{\"data\":[{\"model\":\"other\"}]}}");
#else
        puts("{\"id\":2,\"result\":{\"data\":[{\"model\":\"gpt-6.3-astra\",\"supportedReasoningEfforts\":[{\"reasoningEffort\":\"medium\"}],\"isDefault\":false}]}}");
#endif
        return 0;
    }
    REQUIRE(!strcmp(argv[1],"exec"));
    if (argc==3 && !strcmp(argv[2],"--help"))
        #ifdef NO_EFFORT
        return puts("--model --sandbox --skip-git-repo-check --json") < 0;
#else
        return puts("--effort <LEVEL>\n--model --sandbox --skip-git-repo-check --json --output-schema --output-last-message --image") < 0;
#endif
    FILE *claim=fopen(ROOT "/launch1","wx");
    int round=1;
    if(!claim) {round=2; claim=fopen(ROOT "/launch2","wx");}
    if(!claim) {FILE *overflow=fopen(ROOT "/overflow","w"); if(overflow) fclose(overflow); return 1;}
    fclose(claim);
    REQUIRE(argc>9 && !strcmp(argv[2],"--sandbox") && !strcmp(argv[3],"read-only")
        && !strcmp(argv[4],"--skip-git-repo-check") && !strcmp(argv[5],"--model")
        && !strcmp(argv[6],"gpt-6.3-astra") && !strcmp(argv[7],"--effort") && !strcmp(argv[8],"medium") && !strcmp(argv[9],"--json") && !strcmp(argv[argc-1],"-"));
    char *last=NULL;
    for(int i=10;i<argc-1;i+=2) {
        REQUIRE(i+1<argc-1);
        if(!strcmp(argv[i],"--output-last-message")) last=argv[i+1];
        else if(strcmp(argv[i],"--output-schema")) {
            REQUIRE(!strcmp(argv[i],"-c"));
            char *v=argv[i+1];
            REQUIRE(!strcmp(v,"approval_policy=\"never\"") || !strcmp(v,"web_search=\"disabled\"")
                || !strcmp(v,"features.skip_host_skill_discovery=true")
                || (!strncmp(v,"features.",9) && strstr(v,"=false")));
        }
    }
    char text[96002]={0};
    size_t n=fread(text,1,sizeof text-1,stdin);
    REQUIRE(n && n<=96000 && feof(stdin) && strlen(text)==n);
    int sdk = !!strstr(text,"INSTALLED SDK EVIDENCE");
    int full = !!strstr(text,"Add signed decimal tenths");
    int focused = !!strstr(text,"Focused failure evidence");
    int decimal = !!strstr(text,"/decimal.test.ts");
    int check = !!strstr(text,"\"check\":\"/decimal.test.ts\",\"line\":");
    int contract = !!strstr(text,"@anikitenko/fdo-sdk");
    const char *excluded[]={"File: /palette.test.ts","\"/palette.test.ts\",\"line\":","UNRELATED_PALETTE_147","Displayed decimal reference","9.876543210123456","Independent signed hundredths","-8.101,0.2195"};
    for(int i=0;i<7;i++) REQUIRE(!strstr(text,excluded[i]));
    FILE *received=fopen(round==1? ROOT "/wire1":ROOT "/wire2","wx");
    REQUIRE(received && fwrite(text,1,n,received)==n); fclose(received);
    FILE *receipt=fopen(round==1? ROOT "/dispatch1":ROOT "/dispatch2","wx");
    REQUIRE(receipt);
    fprintf(receipt,"{\"bytes\":%zu,\"model\":\"%s\",\"effort\":\"%s\",\"contract\":%d,\"check\":%d,\"sdk\":%d,\"full\":%d,\"focused\":%d,\"decimal\":%d}", n,argv[6],argv[8],contract,check,sdk,full,focused,decimal);
    fflush(receipt); fsync(fileno(receipt)); fclose(receipt);
    REQUIRE(sdk && contract && (round==1 ? full : (focused && decimal && check)));
#ifdef INTERRUPT
    if(round==INTERRUPT) {
    puts("{\"type\":\"turn.failed\",\"usage\":{\"input_tokens\":17}}");
    return 1;
    }
#endif
    FILE *answer=fopen(round==1? ROOT "/answer1":ROOT "/answer2","r");
    REQUIRE(answer);
    if(!last) {
        FILE *event=fopen(round==1? ROOT "/event1":ROOT "/event2","r");
        REQUIRE(event && fgets(text,sizeof text,event)); puts(text); fclose(event);
    } else {
    FILE *out=fopen(last,"w"); REQUIRE(out);
    while(fgets(text,sizeof text,answer)) fputs(text,out);
    fclose(out); } fclose(answer);
    puts("{\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":17,\"output_tokens\":1}}");
    return 0;
}
