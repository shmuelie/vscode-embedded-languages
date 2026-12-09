# Markdown Embedded Languages Examples

## Fenced Code Blocks

```python
print("Hello, World!")
```

```ts
const greeting: string = "Hello, World!";
console.log(greeting);
```

```c++
#include <iostream>

int main() {
  std::cout << "Hello, World!" << std::endl;
  return 0;
}
```

## Nested YAML with Embedded Block-Scalars

```yaml
script: | # python
  print("Hello from YAML inside Markdown!")
```

## Blockquote & List Fenced Code Blocks

> ```sql
> SELECT * FROM Example WHERE content = 'Hello, World!';
> ```

- List item:

  ```json
  {
    "message": "Hello, World!"
  }
  ```

## Comment Directives for Unlabeled & Indented Code Blocks

<!-- embedded-languages: python -->

```
def greet():
    print("Highlighted via directive")
```

    def greet_indented():
        print("Indented block highlighted via directive")

<!-- embedded-languages -->

```
Not highlighted after reset directive
```
