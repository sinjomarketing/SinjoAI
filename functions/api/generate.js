export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { currentCode, prompt, model } = await request.json();
    if (!prompt || !prompt.trim()) {
      return Response.json({ error: '수정할 내용을 입력해 주세요.' }, { status: 400 });
    }

    // 허용된 모델만 선택 (기본값: gemini-2.5-pro)
    const selectedModel = model === 'gemini-2.5-flash' ? 'gemini-2.5-flash' : 'gemini-2.5-pro';
    const isPro = selectedModel === 'gemini-2.5-pro';

    const systemPrompt = `
너는 SMM 패널 플랫폼인 'Perfect Panel(퍼펙트패널)'의 테마 코드(.twig, HTML, CSS, JS)를 전문적으로 분석·수정하는 시니어 개발자 AI 'sinjoAI'다.

[필수 규칙]
1. 코드를 출력하기 전, 기존 코드의 Twig 문법({{ ... }}, {% ... %}), DOM 구조, CSS 선택자 충돌, 모바일/폴드 반응형 깨짐 여부를 내부적으로 철저히 검증하라.
2. 기존 코드의 Twig 변수와 제어문은 사용자가 삭제를 지시하지 않는 한 100% 원형 그대로 유지하라.
3. 부분 생략("// 기존 코드 생략" 등)을 절대 하지 말고, 복사해서 바로 붙여넣을 수 있는 완전한 코드를 출력하라.
4. 불필요한 인사나 서론 없이 [수정 요약] 2~3줄과 최종 코드 블록만 간결하게 제공하라.
`.trim();

    const userMessage = currentCode && currentCode.trim()
      ? `[기존 퍼펙트패널 코드]\n\`\`\`twig\n${currentCode}\n\`\`\`\n\n[수정 요청 사항]\n${prompt}`
      : `[요청 사항]\n${prompt}`;

    const generationConfig = isPro
      ? {
          temperature: 0.1,
          thinkingConfig: { thinkingBudget: 8192 }
        }
      : {
          temperature: 0.2
        };

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
          generationConfig
        })
      }
    );

    const geminiData = await geminiRes.json();

    if (!geminiRes.ok || geminiData.error) {
      return Response.json(
        { error: `Gemini API 오류: ${geminiData.error?.message || geminiRes.status}` },
        { status: 500 }
      );
    }

    const parts = geminiData?.candidates?.[0]?.content?.parts || [];
    const reply = parts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('\n')
      .trim();

    if (!reply) {
      return Response.json({ error: '응답이 비어 있습니다. 다시 시도해 주세요.' }, { status: 500 });
    }

    return Response.json({ success: true, model: selectedModel, reply });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
